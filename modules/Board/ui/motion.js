/* Lens, support and camera travel are independent controls in the preview. */
(() => {
  "use strict";
  const B = window.BoardRender = window.BoardRender || {};
  const motions = [], lookup = new Map();
  const vector = () => ({right:0,up:0,advance:0,pan:0,tilt:0,roll:0,orbit:0,zoom:0,focus:0,followX:0,followZ:0,reAim:0});
  const ramp = (t) => t*t*(3-2*t);
  const degrees = a => a*Math.PI/180;
  const travel=(k,amount)=>t=>({[k]:amount*t});
  function add(id,label,group,description,fn) {
    const spec={id,label,group,description};
    motions.push(spec); lookup.set(id,{...spec,fn});
  }
  add("static","固定镜头","基础","机位和取景保持固定，观察画内动作。",()=>({}));
  add("push","向前推轨","轨道与跟随","摄影机向主体靠近；近景物比远景物更快离开画框。",travel("advance",0.34));
  add("pull","向后拉轨","轨道与跟随","从主体向后退开，逐渐看见人物与周围空间的关系。",travel("advance",-0.58));
  add("creep","缓慢逼近","轨道与跟随","短距离缓推，将注意力逐步集中在主体身上。",travel("advance",0.13));
  add("track_left","向左横移","轨道与跟随","机身向左平移，保持镜头朝向；前景相对背景产生视差。",travel("right",-1.0));
  add("track_right","向右横移","轨道与跟随","机身向右平移，保持镜头朝向，适合交代并列人物。",travel("right",1.0));
  add("slide_diagonal","斜向进轨","轨道与跟随","摄影机沿斜线接近主体，同时改变距离与遮挡关系。",t=>({right:.8*t,advance:.25*t}));
  add("follow_side","侧向跟拍","轨道与跟随","摄影机与人物同速横向移动，环境向后滑动。",t=>({right:1.5*t,followX:1.5*t}));
  add("lead","后退领拍","轨道与跟随","人物向摄影机接近，摄影机随之前退，保留面部和身后环境。",t=>({advance:-.24*t,followZ:-.24*t}));
  add("chase","向前跟拍","轨道与跟随","人物向纵深移动，摄影机沿其运动路线同速向前。",t=>({advance:.27*t,followZ:.27*t}));
  add("pass_by","超越主体","轨道与跟随","摄影机侧向移动快于人物，主体从画面一侧退向另一侧。",t=>({right:1.85*t,followX:.65*t}));
  add("reverse_track","反向交错","轨道与跟随","主体和摄影机相向横移，使两者之间的相对运动加快。",t=>({right:.76*t,followX:-.54*t}));
  add("pan_left","向左摇","云台与轴转","光心固定，镜头围绕垂直轴向左转动。",travel("pan",-degrees(22)));
  add("pan_right","向右摇","云台与轴转","光心固定，镜头向右转动，依次观察场内不同位置。",travel("pan",degrees(22)));
  add("tilt_up","上仰摇","云台与轴转","机身位置固定，镜头从低处转向高处。",travel("tilt",degrees(18)));
  add("tilt_down","下俯摇","云台与轴转","从高处向下转动镜头，改变上下取景范围。",travel("tilt",-degrees(18)));
  add("whip_left","向左甩摇","云台与轴转","前后短暂停留，中间快速向左转动。",t=>({pan:-degrees(33)*ramp(Math.max(0,Math.min(1,(t-.25)/.48)))}));
  add("whip_right","向右甩摇","云台与轴转","由静止快速向右甩动，再停在新的取景方向。",t=>({pan:degrees(33)*ramp(Math.max(0,Math.min(1,(t-.25)/.48)))}));
  add("roll_cw","顺时针滚转","云台与轴转","围绕镜头光轴旋转，地平线逐步倾斜。",travel("roll",degrees(24)));
  add("roll_ccw","逆时针滚转","云台与轴转","光轴固定，画面向相反方向滚转。",travel("roll",-degrees(24)));
  add("pan_survey","往返巡视","云台与轴转","先望向侧面，再返回原本的注视方向。",t=>({pan:degrees(21)*Math.sin(Math.PI*t)}));
  add("boom_up","垂直升机","升降与弧线","整体升高摄影机，保持原来朝向，逐渐越过近处物体。",travel("up",1));
  add("boom_down","垂直降机","升降与弧线","摄影机垂直下降，视点从高处落向人物高度。",travel("up",-1));
  add("crane_up","升臂俯看","升降与弧线","摇臂向上后方升起，镜头持续朝向主体。",t=>({up:1.9*t,advance:-.28*t,reAim:t}));
  add("crane_down","降臂贴近","升降与弧线","摄影机降低并轻微前移，保持主体在场。",t=>({up:-1.15*t,advance:.12*t,reAim:t}));
  add("orbit","顺向弧移","升降与弧线","摄影机绕主体沿圆弧移动，始终朝向主体。",travel("orbit",degrees(50)));
  add("orbit_left","反向弧移","升降与弧线","围绕主体向相反方向改变观察角度，保持视线落点。",travel("orbit",-degrees(50)));
  add("half_orbit","半环绕","升降与弧线","围绕主体移动半圈，检验人物背景和左右关系的变化。",travel("orbit",Math.PI));
  add("full_orbit","整圈环绕","升降与弧线","沿完整圆周环绕人物一圈，检验全方向场面布局。",travel("orbit",2*Math.PI));
  add("aerial","航拍掠行","升降与弧线","从高位斜向穿越空间，强调地面结构和纵深。",t=>({up:1.55*t,advance:.28*t,right:1.2*t,reAim:.75*t}));
  add("zoom_in","光学变焦推近","镜头与焦点","机位固定，焦距增长；主体和背景按相同比例放大。",travel("zoom",Math.log(1.65)));
  add("zoom_out","光学变焦拉远","镜头与焦点","机位固定，缩短焦距，扩展画面所含空间。",travel("zoom",Math.log(.68)));
  add("snap_zoom","快速变焦","镜头与焦点","焦距在短时间内迅速增加，再保持新景别。",t=>({zoom:Math.log(1.8)*ramp(Math.max(0,Math.min(1,(t-.32)/.24)))}));
  add("rack","前景移焦到后景","镜头与焦点","焦点由近处人物平滑移至纵深人物；观察信息交接。",travel("focus",1));
  add("rack_near","后景移焦到前景","镜头与焦点","从后景清晰转为近景清晰，突出前景反应。",t=>({focus:-t}));
  add("dolly_zoom","推轨同步拉焦距","镜头与焦点","向前推轨时缩短焦距，尽量维持主体大小，背景透视发生变化。",t=>({advance:.36*t,zoom:Math.log(1-.36*t)}));
  add("reverse_dolly_zoom","拉轨同步推焦距","镜头与焦点","向后拉轨时加长焦距，主体大小大体稳定，背景被拉近。",t=>({advance:-.53*t,zoom:Math.log(1+.53*t)}));
  add("handheld","手持呼吸感","机身质感","小幅、不匀速的机身位移与转角，模拟手持观察。",t=>({right:.055*Math.sin(t*26)+.022*Math.sin(t*51),up:.028*Math.sin(t*31),roll:degrees(1.3)*Math.sin(t*17),pan:degrees(.55)*Math.sin(t*39)}));
  add("walking","步行主观镜头","机身质感","向前行走带来规律的上下起伏与轻微摇摆。",t=>({advance:.24*t,up:.06*Math.sin(t*14*Math.PI),right:.04*Math.sin(t*7*Math.PI),roll:degrees(1.3)*Math.sin(t*7*Math.PI)}));
  add("steadicam","稳定器游走","机身质感","沿平滑的曲线路径穿行，较少传递步伐震动。",t=>({advance:.26*t,right:.8*Math.sin(t*Math.PI),reAim:.65*t}));
  add("vehicle","车载并行","机身质感","摄影机沿路面平稳滑行，人物与远景的相对位置持续变化。",t=>({right:2*t,followX:1.5*t,up:.019*Math.sin(t*33)}));
  add("rise_reveal","越障揭示","升降与弧线","机身升高并向前越过前景遮挡，揭示后方主体。",t=>({advance:.19*t,up:.85*t,reAim:t}));
  add("counter_pan","横移反摇","轨道与跟随","向右移动机身，同时向左调整取景，稳定主体在画面中的位置。",t=>({right:1.12*t,reAim:t}));
  function combo(id,label,description,stages) {
    // One stage is one time interval. IDs in the same stage are simultaneous.
    const fn=t=>{
      const out=vector();
      for(let i=0;i<stages.length;i++){
        const local=Math.min(1,Math.max(0,t*stages.length-i));
        for(const m of stages[i]){
          const delta=lookup.get(m).fn(ramp(local));
          for(const [key,n] of Object.entries(delta))out[key]+=n;
        }
      }
      return out;
    };
    add(id,label,"组合运镜",description,fn);
    motions[motions.length-1].steps=stages;
  }
  [
    ["enter_hold","推入后停留","先进入人物，再停在反应上。",[["push"],["static"]]],
    ["hold_pull","停留后退出","给表演留出时间，再拉开交代空间。",[["static"],["pull"]]],
    ["find_close","横移发现后推近","横移揭开遮挡，随后接近刚发现的主体。",[["counter_pan"],["push"]]],
    ["look_leave","先摇看再拉开","改变注视方向后，拉开显示相邻空间。",[["pan_left"],["pull"]]],
    ["crane_push","降臂接前推","从高处接近人物，再沿视轴向前。",[["crane_down"],["creep"]]],
    ["depart_rise","后拉升臂","拉开后提高视点，逐步建立环境。",[["pull"],["crane_up"]]],
    ["follow_react","侧跟接近景","侧向跟随移动的人，停步后缓推反应。",[["follow_side"],["creep"]]],
    ["orbit_emphasis","弧移推近","绕到人物侧面后推进，让表情成为终点。",[["orbit"],["creep"]]],
    ["spiral_in","螺旋靠近","沿弧线绕行并缩短与主体的距离。",[["orbit","push"]]],
    ["spiral_out","螺旋远离","同时绕行与后退，让更多环境进入画框。",[["orbit_left","pull"]]],
    ["rise_orbit","升高环绕","弧形走位与升臂同步，检验高处遮挡。",[["orbit","crane_up"]]],
    ["drop_orbit","下沉环绕","降低视点并改变主体的侧面轮廓。",[["orbit_left","crane_down"]]],
    ["tilt_reveal","推近后仰摇","先接近局部，再向上揭示更高处的线索。",[["creep"],["tilt_up"]]],
    ["inspect_down","横移后俯摇","横移到观察点，再低头查看细部。",[["track_right"],["tilt_down"]]],
    ["push_rack","推近并移焦","接近时，将注意力从近处交给后方主体。",[["creep","rack"]]],
    ["pull_rack","拉开并回焦","拉远镜头，焦点从远处回到前景人物。",[["pull","rack_near"]]],
    ["slide_rack","横移移焦","机位横移改变重叠，焦点同时转向后景。",[["track_left","rack"]]],
    ["rise_rack","越障后移焦","越过遮挡后，让后景成为新的锐焦主体。",[["rise_reveal"],["rack"]]],
    ["whip_settle","甩摇后缓推","先迅速转移视线，随后平缓接近。",[["whip_right"],["creep"]]],
    ["approach_reverse","逼近再后退","推进蓄势，再退开看见周围变化。",[["push"],["pull"]]],
    ["observe_return","摇看后复位","从人物摇向线索，再摇回原人物。",[["pan_right"],["pan_left"]]],
    ["tracking_reveal","并行后绕前","先侧向跟随，随后绕至新的面向。",[["follow_side"],["orbit_left"]]],
    ["follow_recede","跟拍后掉队","先与人物同速，再后拉拉开两者距离。",[["chase"],["pull"]]],
    ["cross_observe","反向交错再回望","人物交错经过后，摄影机反摇回望。",[["reverse_track"],["pan_left"]]],
    ["bank_in","推进并滚转","靠近主体时倾斜画框，改变稳定感。",[["creep","roll_cw"]]],
    ["shake_in","手持推进","向前靠近时保留不规则的小幅晃动。",[["push","handheld"]]],
    ["rail_to_zoom","移轨接变焦","先借视差移动，然后改变焦距重新框取细节。",[["counter_pan"],["zoom_in"]]],
    ["dolly_orbit","环绕接滑动变焦","先确认人物背景，再使空间压缩感发生变化。",[["orbit"],["dolly_zoom"]]],
    ["survey_settle","升起巡视后停住","升高、摇看、停留，分三拍交代地点。",[["crane_up"],["pan_right"],["static"]]],
    ["space_to_detail","交代空间到细节","横向建立关系、推进人物、最后拉焦至后景。",[["counter_pan"],["push"],["rack"]]],
    ["through_and_turn","穿行后回转","平滑进入空间，再转头查看侧面的变化。",[["steadicam"],["pan_left"]]],
    ["drop_follow_rise","下降、并行、升离","由高位进入，随后贴人物移动，最后拉开升高。",[["crane_down"],["follow_side"],["crane_up"]]],
  ].forEach(x=>combo(...x));
  B.motions = motions;
  B.cameraMotion = (shot,time) => {
    const t=Math.min(1,Math.max(0,Number(time)||0)),v=vector();
    let steps=Array.isArray(shot.moves)&&shot.moves.length?shot.moves:[{id:shot.motion||"static",weight:1}];
    steps=steps.map(s=>typeof s==="string"?{id:s,weight:1}:s).filter(s=>s&&lookup.has(s.id));
    const sum=steps.reduce((a,s)=>a+(Math.max(.05,Number(s.weight)||1)),0)||1;
    const intensity=Math.min(2,Math.max(.2,Number(shot.intensity)||1));
    let start=0;
    for(const step of steps){
      const length=Math.max(.05,Number(step.weight)||1)/sum;
      const raw=Math.max(0,Math.min(1,(t-start)/length));
      const u=shot.ease==="linear"||step.ease==="linear"?raw:ramp(raw);
      const d=lookup.get(step.id).fn(u);
      const gain=Math.min(2,Math.max(.2,Number(step.intensity)||1))*intensity;
      for(const [k,val] of Object.entries(d)) v[k]+=val*gain;
      start+=length;
    }
    return v;
  };
})();
