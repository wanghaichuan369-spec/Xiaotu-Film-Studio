/* Local joint adjustments in degrees, layered on top of each performance preset. */
(() => {
  "use strict";
  const channels = [
    ["armL","左臂抬起",-70,160], ["armR","右臂抬起",-70,160],
    ["elbowL","左肘屈伸",-100,135], ["elbowR","右肘屈伸",-100,135],
    ["kneeL","左膝屈伸",-85,125], ["kneeR","右膝屈伸",-85,125],
    ["headTilt","低头／仰头",-55,55], ["bodyLean","上身前倾",-55,65]
  ].map(([id,label,min,max])=>({id,label,min,max,step:1}));
  function apply(input, values) {
    if(!input || !values || !channels.some(({id})=>Number(values[id])))return input;
    const pose={...input};
    function rotate(pivot, joints, field, direction, axis) {
      const channel=channels.find(v=>v.id===field);
      const angle=Math.max(channel.min,Math.min(channel.max,Number(values[field])||0))*direction*Math.PI/180;
      const origin=pose[pivot];
      if(!angle||!origin)return;
      const s=Math.sin(angle),c=Math.cos(angle);
      for(const name of joints){
        const p=pose[name];if(!p)continue;
        const x=p.x-origin.x,y=p.y-origin.y,z=p.z-origin.z;
        pose[name]=axis==='x'
          ? {x:p.x,y:origin.y+c*y-s*z,z:origin.z+s*y+c*z}
          : {x:origin.x+c*x-s*y,y:origin.y+s*x+c*y,z:p.z};
      }
    }
    for(const [side,suffix,sign] of [["left","L",1],["right","R",-1]]){
      rotate(side+"Elbow",[side+"Wrist",side+"Hand"],"elbow"+suffix,-1,"x");
      rotate(side+"Shoulder",[side+"Elbow",side+"Wrist",side+"Hand"],"arm"+suffix,sign,"z");
      rotate(side+"Knee",[side+"Ankle",side+"Foot"],"knee"+suffix,1,"x");
    }
    rotate("neck",["head","nose"],"headTilt",1,"x");
    rotate("pelvis",["chest","neck","head","nose","leftShoulder","leftElbow","leftWrist","leftHand","rightShoulder","rightElbow","rightWrist","rightHand"],"bodyLean",1,"x");
    return pose;
  }
  window.StagePose={channels,apply};
})();
