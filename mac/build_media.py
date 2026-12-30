from pathlib import Path
import os,subprocess,shutil
base=Path(__file__).resolve().parent
buildroot=Path(os.environ.get('STUDIO_MAC_BUILD',base/'build')).absolute()
buildroot.mkdir(exist_ok=True,parents=True)
upstream=buildroot/'source'
ffsrc=upstream/'ffmpeg-9.0.3'
xsrc=upstream/'x264-b35605ace3ddf7c1a5d67a2eb553f034aef41d55'
prefix=buildroot/'codec'
build=buildroot/'media-build'
build.mkdir(exist_ok=True)
sdk=subprocess.check_output(['/usr/bin/xcrun','--sdk','macosx','--show-sdk-path'],text=True).strip()
flags='-target arm64-apple-macos13.0 -isysroot '+sdk
env={**os.environ,'MACOSX_DEPLOYMENT_TARGET':'13.0','PATH':'/usr/bin:/bin:/usr/sbin:/sbin','CC':'clang','CFLAGS':flags,'LDFLAGS':flags,'SDKROOT':sdk}
def run(cwd, *args):
    subprocess.run(list(map(str,args)),cwd=cwd,env=env,check=True)
upstream.mkdir(exist_ok=True,parents=True)
for path,archive in [(xsrc,'x264.tar.gz'),(ffsrc,'ffmpeg-9.0.3.tar.xz')]:
    if not path.is_dir():run(upstream,'/usr/bin/tar','-xf',buildroot/'cache'/archive)
if not (prefix/'lib/libx264.a').exists():
    run(xsrc,'./configure','--prefix='+str(prefix),'--enable-static','--enable-pic','--disable-cli','--disable-opencl','--disable-avs','--disable-lavf','--disable-ffms','--disable-gpac')
    run(xsrc,'make','-j6','install')
pkg=build/'pkg-config'
pkg.write_text("""#!/bin/sh
case "$*" in
    *--version*) echo 1.9.5 ;;
    *--cflags*x264*) echo "-I$X264_ROOT/include" ;;
    *--libs*x264*) echo "-L$X264_ROOT/lib -lx264 -lpthread -lm -ldl" ;;
    *--variable=includedir*x264*) echo "$X264_ROOT/include" ;;
    *--exists*x264*) test -f "$X264_ROOT/lib/libx264.a" ;;
    *) exit 1 ;;
esac
""")
pkg.chmod(0o755)
env['X264_ROOT']=str(prefix)
if not (build/'config.h').exists():
    run(build,ffsrc/'configure','--arch=arm64','--target-os=darwin','--cc=clang','--enable-cross-compile','--extra-cflags='+flags,'--extra-ldflags='+flags,'--disable-autodetect','--disable-doc','--disable-debug','--disable-ffplay','--disable-network','--disable-hwaccels','--disable-encoders','--enable-encoder=libx264,aac,alac,flac,pcm_s16le,pcm_s24le,pcm_s32le,pcm_f32le,pcm_s16be,pcm_s24be,rawvideo,mjpeg,png,gif,bmp,tiff,wrapped_avframe','--enable-libx264','--enable-gpl','--enable-zlib','--enable-bzlib','--enable-videotoolbox','--pkg-config=./pkg-config','--enable-static','--disable-shared')
run(build,'make','-j8','ffmpeg','ffprobe')
for tool in ['ffmpeg','ffprobe']:
    run(build,'strip','-S',tool)
    run(build,'codesign','--force','--sign','-',tool)
    run(build,'./'+tool,'-version')

libs=[build/f'lib{lib}/lib{lib}.a' for lib in ['avformat','avcodec','swresample','avutil']]
run(build,'/usr/bin/clang++','-target','arm64-apple-macos13.0','-O2','-std=c++17','-dynamiclib','-I',build,'-idirafter',ffsrc,'-Wl,-install_name,@loader_path/probe_deep.dylib',base/'native/probe_native.cpp',*libs,prefix/'lib/libx264.a','-lm','-lbz2','-lz','-framework','VideoToolbox','-framework','CoreMedia','-framework','CoreVideo','-framework','CoreFoundation','-framework','CoreServices','-o',build/'probe_deep.dylib')
