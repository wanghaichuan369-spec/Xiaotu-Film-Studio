"""Run the local HTDemucs 6-source model once. No media discovery or downloads."""
import argparse
from contextlib import ExitStack
import json
import math
import os
from pathlib import Path
import shutil
import struct
import sys
import threading

RATE = 44100
FRAME_BYTES = 8  # interleaved stereo float32
SEGMENT = 343980
OVERLAP = SEGMENT // 4
STEP = SEGMENT - OVERLAP
NAMES = ('drums.wav', 'bass.wav', 'other.wav', 'vocals.wav', 'guitar.wav', 'piano.wav')


class WorkerError(Exception):
    pass


class Cancelled(WorkerError):
    pass


class Arguments(argparse.ArgumentParser):
    def error(self, message):
        raise WorkerError('分轨参数不完整。')


def report(**data):
    print(json.dumps(data, ensure_ascii=False, separators=(',', ':')), flush=True)


def check_cancel(path):
    if path.exists():
        raise Cancelled('已取消分轨。')


def wave_header(frames):
    """IEEE float WAVEFORMATEX, including the non-PCM fact chunk."""
    size = frames * FRAME_BYTES
    fmt = struct.pack('<4sIHHIIHHH', b'fmt ', 18, 3, 2, RATE, RATE * FRAME_BYTES, FRAME_BYTES, 32, 0)
    fact = struct.pack('<4sII', b'fact', 4, min(frames, 0xffffffff))
    riff = 4 + len(fmt) + len(fact) + 8 + size
    if riff <= 0xffffffff:
        head = struct.pack('<4sI4s', b'RIFF', riff, b'WAVE')
    else:
        head = struct.pack('<4sI4s4sIQQQI', b'RF64', 0xffffffff, b'WAVE', b'ds64', 28,
                           riff + 36, size, frames, 0)
        size = 0xffffffff
    return head + fmt + fact + struct.pack('<4sI', b'data', size)


def load_runtime(model):
    for key in ('OMP_NUM_THREADS', 'OPENBLAS_NUM_THREADS', 'MKL_NUM_THREADS', 'VECLIB_MAXIMUM_THREADS'):
        os.environ[key] = '1'
    try:
        import numpy as np
        import onnxruntime as ort
        ort.disable_telemetry_events()
    except Exception as exc:
        raise WorkerError('本地分轨组件无法加载，请检查安装包是否完整。') from exc
    options = ort.SessionOptions()
    options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    options.intra_op_num_threads = max(1, min(4, (os.cpu_count() or 2) // 2))
    options.inter_op_num_threads = 1
    options.log_severity_level = 3
    options.add_session_config_entry('session.intra_op.allow_spinning', '0')
    options.add_session_config_entry('session.inter_op.allow_spinning', '0')
    try:
        session = ort.InferenceSession(str(model), sess_options=options, providers=['CPUExecutionProvider'])
        expected = [('mix', [1, 2, SEGMENT]), ('stems', [1, len(NAMES), 2, SEGMENT])]
        actual = [(port.name, port.shape) for port in session.get_inputs() + session.get_outputs()]
        if actual != expected:
            raise ValueError()
    except Exception as exc:
        raise WorkerError('六轨模型无法读取或版本不匹配。') from exc
    return np, session, ort.RunOptions()


def stream(args, frames, outputs, np, session, run_options):
    # Only the overlap is retained. A cosine crossfade sums to one, including
    # at seams. The outside edges of the first and last windows stay untouched.
    ramp = (np.arange(OVERLAP, dtype=np.float32) + .5) * (math.pi / OVERLAP)
    incoming = .5 - .5 * np.cos(ramp)
    outgoing = 1 - incoming
    block = np.empty((1, 2, SEGMENT), dtype=np.float32)
    tail = None
    written = 0
    with args.pcm.open('rb') as source:
        while written < frames:
            check_cancel(args.cancel)
            count = min(SEGMENT, frames - written)
            final = written + count == frames
            source.seek(written * FRAME_BYTES)
            raw = source.read(count * FRAME_BYTES)
            if len(raw) != count * FRAME_BYTES:
                raise WorkerError('音频数据不完整，请重新解码。')
            # Center a short single clip to avoid predicting at the model boundary.
            pad = (SEGMENT - count) // 2 if written == 0 else 0
            if count != SEGMENT:
                block.fill(0)
            block[0, :, pad:pad + count] = np.frombuffer(raw, '<f4').reshape(count, 2).T
            if not np.isfinite(block).all():
                raise WorkerError('音频包含无效采样值，请重新解码。')
            try:
                prediction = session.run(['stems'], {'mix': block}, run_options)[0]
            except Exception as exc:
                check_cancel(args.cancel)
                raise WorkerError('本地模型分轨失败，请检查可用内存和模型文件。') from exc
            check_cancel(args.cancel)
            stems = prediction[0, :, :, pad:pad + count]
            if not np.isfinite(stems).all():
                raise WorkerError('分轨结果包含无效采样值。')
            if tail is not None:
                stems[:, :, :OVERLAP] *= incoming
                stems[:, :, :OVERLAP] += tail
            length = count if final else STEP
            tail = None if final else stems[:, :, STEP:] * outgoing
            # No per-track normalization or clipping. Stereo samples stay aligned.
            for channel_pair, target in zip(stems, outputs):
                check_cancel(args.cancel)
                target.write(channel_pair[:, :length].T.astype('<f4', copy=False).tobytes())
            del channel_pair, stems, prediction
            written += length
            report(progress=round(.06 + .93 * written / frames, 6))


def separate(args):
    check_cancel(args.cancel)
    if not args.pcm.is_file() or not args.model.is_file():
        raise WorkerError('缺少已解码的音频或六轨模型文件。')
    if not args.out.is_dir() or any(args.out.iterdir()):
        raise WorkerError('分轨输出目录必须已存在且为空。')
    size = args.pcm.stat().st_size
    if not size or size % FRAME_BYTES:
        raise WorkerError('输入应为 44.1 kHz 双声道浮点音频。')
    if shutil.disk_usage(args.out).free < size * len(NAMES) + 65536:
        raise WorkerError('磁盘可用空间不足，无法写入六条音轨。')
    frames = size // FRAME_BYTES
    header = wave_header(frames)
    report(progress=0.01)
    np, session, options = load_runtime(args.model)
    check_cancel(args.cancel)
    report(progress=0.06)
    stopped = threading.Event()

    def monitor():
        while not stopped.wait(.15):
            if args.cancel.exists():
                # Let ORT leave a running block rather than waiting for the next one.
                options.terminate = True
                return

    watcher = threading.Thread(target=monitor, name='stem-cancel', daemon=True)
    watcher.start()
    created = []
    try:
        with ExitStack() as files:
            outputs = []
            for name in NAMES:
                target = args.out / name
                output = files.enter_context(target.open('xb'))
                created.append(target)
                output.write(header)
                outputs.append(output)
            stream(args, frames, outputs, np, session, options)
        check_cancel(args.cancel)
        if any(path.stat().st_size != size + len(header) for path in created):
            raise WorkerError('音轨写入不完整，请检查磁盘空间。')
    except BaseException:
        for path in created:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass
        raise
    finally:
        stopped.set()
        watcher.join(timeout=.5)


def main():
    sys.stdout.reconfigure(encoding='utf-8', errors='replace', line_buffering=True)
    try:
        parser = Arguments(add_help=False)
        for name in ('pcm', 'out', 'model', 'cancel'):
            parser.add_argument('--' + name, type=Path, required=True)
        separate(parser.parse_args())
        report(progress=1.0)
        report(done=True, files=NAMES)
        return 0
    except WorkerError as exc:
        report(error=str(exc))
        return 2 if isinstance(exc, Cancelled) else 1
    except OSError:
        report(error='音频读写失败，请检查磁盘空间和目录权限。')
    except MemoryError:
        report(error='可用内存不足，请关闭其他大型应用再试。')
    except Exception:
        report(error='分轨服务异常，请检查本地运行组件。')
    return 1


if __name__ == '__main__':
    raise SystemExit(main())
