"""Rebuild the camera in Blender coordinates. Viewport has vertical 24 mm film gate."""
import bpy as b, json, sys, math, re
from mathutils import Vector, Matrix
source,out=sys.argv[-2:]
with open(source) as fp:r=json.load(fp)
b.ops.wm.read_factory_settings(use_empty=True)
s=b.context.scene
s.render.fps=24
s.render.resolution_x=max(64,min(4096,int(r['w'])))
s.render.resolution_y=max(64,min(4096,int(r['h'])))
s.render.resolution_percentage=100
s.frame_start=1;s.frame_end=len(r['frames'])
s.world=b.data.worlds.new('环境');s.world.color=(.4,.42,.45)
def add(name,block):
    obj=b.data.objects.new(name,block);s.collection.objects.link(obj);return obj
def vec(v):
    if len(v)!=3 or not all(isinstance(x,(int,float)) and abs(x)<100000 for x in v):raise ValueError()
    return Vector(v)
def xyz(v):
    x,y,z=vec(v);return Vector((x,z,y))
lens=b.data.cameras.new('分镜 · 24 mm 画门')
cam=add('摄影机 · '+str(r.get('name',''))[:34],lens)
s.camera=cam
cam.rotation_mode='QUATERNION'
lens.sensor_fit='VERTICAL';lens.sensor_height=24
lens.clip_start=.08;lens.clip_end=1000
lens.shift_x=(.5-r['cx'])*s.render.resolution_x/s.render.resolution_y
lens.shift_y=r['cy']-.5
previous=None
for i,(pos,forward,right,up,roll,mm) in enumerate(r['frames'],1):
    cam.location=xyz(pos)
    a,bv=xyz(right),xyz(up)
    co=math.cos(roll);si=math.sin(roll)
    q=Matrix((co*a+si*bv,-si*a+co*bv,-xyz(forward))).transposed().to_quaternion()
    if previous is not None and q.dot(previous)<0:q.negate()
    previous=q
    cam.rotation_quaternion=q;lens.lens=mm
    for o,k in ((cam,'location'),(cam,'rotation_quaternion'),(lens,'lens')):o.keyframe_insert(data_path=k,frame=i)
if r['mesh']:
    mesh=b.data.meshes.new('首帧布景')
    vs=[];fs=[];mats={};ids=[]
    for color,face in r['mesh']:
        if not 3<=len(face)<=512:continue
        pts=list(dict.fromkeys(tuple(vec(v)) for v in face))
        if len(pts)<3:continue
        fs.append(tuple(range(len(vs),len(vs)+len(pts))));vs.extend(pts)
        nums=re.findall(r'\d+',str(color))
        rgb=bytes.fromhex(color[1:]) if re.fullmatch('#[0-9a-fA-F]{6}',str(color)) else list(map(int,nums[:3])) if len(nums)>=3 else [160]*3
        key=tuple(min(1,x/255)**2.2 for x in rgb)
        if key not in mats:
            mat=b.data.materials.new('色块');mat.diffuse_color=(*key,1)
            mats[key]=len(mats);mesh.materials.append(mat)
        ids.append(mats[key])
    mesh.from_pydata(vs,[],fs)
    for poly,key in zip(mesh.polygons,ids):poly.material_index=key
    mesh.validate();mesh.update()
    add('分镜布景 · 首帧静态',mesh)
light=b.data.lights.new('日光','SUN');light.energy=2
sun=add('日光',light);sun.rotation_euler=(.45,-.42,-.1)
s.render.engine='CYCLES';s.cycles.samples=16
s.frame_set(1)
cam.select_set(True);b.context.view_layer.objects.active=cam
for area in b.context.screen.areas:
    if area.type=='VIEW_3D':
        space=area.spaces.active;space.camera=cam;space.region_3d.view_perspective='CAMERA'
        space.shading.color_type='MATERIAL';space.overlay.show_overlays=False
b.ops.wm.save_as_mainfile(filepath=out,compress=True)
