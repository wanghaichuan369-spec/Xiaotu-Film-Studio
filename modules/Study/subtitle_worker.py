"""Offline subtitle translation. UTF-8 JSON objects in and out, one cue per line."""
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import unicodedata

ROOT = Path(__file__).resolve().with_name('subtitle_models')
DIRECTIONS = {'zh':'en-zh', 'en':'zh-en'}
FILES = ('source.spm', 'target.spm', 'vocab.json', 'config.json', 'generation_config.json',
         'encoder_model_quantized.onnx', 'decoder_model_merged_quantized.onnx')
MAX_INPUT = 1600
MAX_LINE = 32768
BEAMS = 3
HAN = r'\u3400-\u9fff\uf900-\ufaff'


class TranslationError(Exception):
    pass


def verify(direction):
    folder = ROOT / direction
    try:
        manifest = json.loads((ROOT / 'manifest.json').read_text(encoding='utf-8'))
        checks = {row['name']:row for row in manifest}
        for name in FILES:
            row = checks[direction+'/'+name]
            path = folder / name
            if path.stat().st_size != row['bytes']:
                raise ValueError()
            digest = hashlib.sha256()
            with path.open('rb') as f:
                for part in iter(lambda:f.read(1024*1024), b''):
                    digest.update(part)
            if digest.hexdigest() != row['sha256']:
                raise ValueError()
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise TranslationError('离线字幕模型不完整，请检查工作台安装包。') from exc
    return folder


def split(text):
    # Keep a complete, short subtitle together. Split long cues at sentence or word boundaries.
    while len(text)>170:
        candidates = [m.end() for m in re.finditer(r'[。！？!?；;]|\.\s+|[，,]\s*', text[:170])]
        cut = max(candidates or [0])
        if cut<50:
            cut = text.rfind(' ',60,170)
        if cut<0:
            cut = 170
        yield text[:cut].strip()
        text=text[cut:].strip()
    if text:
        yield text


def clean(text, target):
    text = re.sub(r'\s+', ' ', text).strip()
    if target == 'zh':
        text = re.sub(r'(?<=['+HAN+r'，。！？、；：]) (?=['+HAN+r'，。！？、；：])', '', text)
        text = re.sub(r'(?<=['+HAN+r'])[,!?;:]', lambda m:m[0].translate(str.maketrans(',!?;:', '，！？；：')), text)
        text = re.sub(r'(?<=['+HAN+r'])\.$', '。', text)
    else:
        text = re.sub(r'\s+([.,!?;:])',r'\1',text)
    return text


class Translator:
    def __init__(self, target):
        folder = verify(DIRECTIONS[target])
        try:
            import numpy as np
            import onnxruntime as ort
            ort.disable_telemetry_events()
            import sentencepiece as sp
        except Exception as exc:
            raise TranslationError('本机字幕翻译组件无法加载，请检查安装包。') from exc
        self.np = np
        self.target = target
        self.source = sp.SentencePieceProcessor(model_proto=(folder/'source.spm').read_bytes())
        self.output = sp.SentencePieceProcessor(model_proto=(folder/'target.spm').read_bytes())
        self.vocab = json.loads((folder/'vocab.json').read_text(encoding='utf-8'))
        self.words = [''] * len(self.vocab)
        for piece, idx in self.vocab.items():
            self.words[idx] = piece
        config = json.loads((folder/'config.json').read_text(encoding='utf-8'))
        generation = json.loads((folder/'generation_config.json').read_text(encoding='utf-8'))
        self.start = generation['decoder_start_token_id']
        self.end = generation['eos_token_id']
        self.prefix = [self.vocab['>>cmn_Hans<<']] if target == 'zh' else []
        self.blocked = [self.start, self.vocab['<unk>']] + [i for t,i in self.vocab.items() if t.startswith('>>') and t.endswith('<<')]
        heads = config['decoder_attention_heads']
        self.empty = np.empty((1,heads,0,config['d_model']//heads),dtype=np.float32)
        opts = ort.SessionOptions()
        opts.log_severity_level = 3
        opts.intra_op_num_threads = min(2,os.cpu_count() or 1)
        opts.inter_op_num_threads = 1
        opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        opts.add_session_config_entry('session.intra_op.allow_spinning','0')
        opts.add_session_config_entry('session.inter_op.allow_spinning','0')
        opts.enable_mem_pattern = False
        opts.enable_cpu_mem_arena = False
        def session(name):
            return ort.InferenceSession(str(folder/name),sess_options=opts,providers=['CPUExecutionProvider'])
        self.encoder = session('encoder_model_quantized.onnx')
        self.decoder = session('decoder_model_merged_quantized.onnx')
        self.cache = [(i,t.name.replace('present.','past_key_values.',1),'.encoder.' in t.name)
                      for i,t in enumerate(self.decoder.get_outputs()) if t.name.startswith('present.')]

    def translate(self, text):
        src = unicodedata.normalize('NFKC', text)
        src = src.translate(str.maketrans('“”‘’','""\'\''))
        pieces = self.source.encode(src,out_type=str)
        if not pieces:
            return text
        ids = self.prefix + [self.vocab.get(piece,1) for piece in pieces] + [self.end]
        if len(ids)>510:
            raise TranslationError('这条字幕过长，请拆成较短的句子。')
        np = self.np
        tokens = np.asarray([ids],dtype=np.int64)
        mask = np.ones_like(tokens)
        features = self.encoder.run(['last_hidden_state'],{'input_ids':tokens,'attention_mask':mask})[0]
        feed = {'input_ids':np.array([[self.start]],dtype=np.int64),
                'encoder_hidden_states':features,'encoder_attention_mask':mask,
                'use_cache_branch':np.array([False],dtype=np.bool_)}
        for _,key,_ in self.cache:
            feed[key]=self.empty
        paths = [()]
        scores = np.zeros((1,1),dtype=np.float32)
        complete = []
        limit = min(340,max(24,3*len(ids)+14))
        for step in range(limit):
            result = self.decoder.run(None,feed)
            logits = result[0][:,-1,:]
            logits[:,self.blocked] = -np.inf
            if step == 0:
                logits[:,self.end] = -np.inf
            # Discourage decoder loops while retaining genuine repetitions in dialogue.
            for i,path in enumerate(paths):
                if len(path)>=6:
                    for j in range(len(path)-3):
                        if path[j:j+3]==path[-3:]:
                            logits[i,path[j+3]]=-np.inf
            logits -= logits.max(axis=1,keepdims=True)
            logits -= np.log(np.exp(logits).sum(axis=1,keepdims=True))
            logits += scores
            flat = logits.ravel()
            pool = np.argpartition(flat, -2*BEAMS)[-2*BEAMS:]
            choices = sorted(pool,key=lambda ix:float(flat[ix]),reverse=True)
            parents, next_paths, next_scores = [], [], []
            for rank,ix in enumerate(choices):
                row, token = divmod(int(ix), len(self.words))
                score = float(flat[ix])
                if token == self.end:
                    if rank < BEAMS:
                        complete.append((score/(step+1),paths[row]))
                else:
                    parents.append(row)
                    next_paths.append(paths[row]+(token,))
                    next_scores.append(score)
                if len(parents)==BEAMS:
                    break
            if len(complete)>=BEAMS or (complete and max(complete)[0] >= next_scores[0]/(step+1)):
                break
            # The encoder state is identical across beams. Reorder only self-attention
            # keys/values on later steps; the merged ONNX decoder emits empty cross keys then.
            if not step:
                feed['encoder_hidden_states']=features[parents]
                feed['encoder_attention_mask']=mask[parents]
                feed['use_cache_branch'][0]=True
            for idx,name,cross in self.cache:
                if not cross or not step:
                    feed[name]=result[idx][parents]
            feed['input_ids']=np.asarray([[p[-1]] for p in next_paths],dtype=np.int64)
            paths=next_paths
            scores=np.asarray(next_scores,dtype=np.float32).reshape(-1,1)
        if not complete:
            raise TranslationError('此条字幕未能完整翻译。')
        tokens=max(complete)[1]
        answer = clean(self.output.decode([self.words[i] for i in tokens]),self.target)
        if not answer:
            raise TranslationError('此条字幕未能翻译。')
        return answer


class Worker:
    def __init__(self):
        self.active = None

    def process(self,request):
        if not isinstance(request,dict) or request.get('target') not in ('en','zh') or not isinstance(request.get('text'),str):
            raise TranslationError('请提供字幕文本和目标语言。')
        text,target=request['text'].strip(),request['target']
        if len(text)>MAX_INPUT:
            raise TranslationError('这条字幕过长，请拆开后再翻译。')
        if not text or not re.search('['+HAN+']' if target=='en' else '[a-zA-Z]',text):
            return text
        if self.active is None or self.active.target != target:
            self.active = None
            self.active = Translator(target)
        lines=[]
        for line in text.splitlines():
            chunks=split(' '.join(line.split()))
            joiner='' if target=='zh' else ' '
            lines.append(joiner.join(self.active.translate(part) for part in chunks if part))
        return '\n'.join(lines)


def main():
    for key in ('OMP_NUM_THREADS','OPENBLAS_NUM_THREADS','MKL_NUM_THREADS','VECLIB_MAXIMUM_THREADS'):
        os.environ[key]='1'
    sys.stdout.reconfigure(encoding='utf-8',errors='replace',line_buffering=True)
    worker=Worker()
    stream=sys.stdin.buffer
    while True:
        raw=stream.readline(MAX_LINE+1)
        if not raw:
            return
        try:
            if len(raw)>MAX_LINE:
                while raw and not raw.endswith(b'\n'):
                    raw=stream.readline(MAX_LINE+1)
                raise TranslationError('字幕请求过长。')
            result={'text':worker.process(json.loads(raw.decode('utf-8')))}
        except TranslationError as exc:
            result={'error':str(exc)}
        except (ValueError,TypeError,UnicodeError):
            result={'error':'请检查字幕文本的格式。'}
        except Exception:
            result={'error':'本机字幕翻译失败，请检查组件和可用内存。'}
        print(json.dumps(result,ensure_ascii=False,separators=(',',':')),flush=True)


if __name__=='__main__':
    main()
