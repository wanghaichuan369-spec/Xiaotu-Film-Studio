/* Reusable starting scenes. All geometry and keys remain native editable stage objects. */
(() => {
  "use strict";
  const uid=()=>crypto.randomUUID().replaceAll('-','');
  const object=(model,name,x,z,color,more={})=>({id:uid(),model,name,x,y:0,z,rx:0,ry:0,rz:0,scale:1,color,action:'idle',speed:1,phase:0,keys:[],...more});
  const camera=()=>({x:0,y:0,z:0,yaw:0,pitch:0,roll:0,focal:0,keys:[]});
  const empty=()=>({background:'studio',hideSubjects:true,objects:[],camera:camera()});
  const art={apricot:'#cc744e',teal:'#497677',pale:'#d4b38b',dark:'#53625c',leaf:'#739678',blue:'#637e97'};
  function model(ids,actor=false){
    for(const id of ids){if(StageModels.models.some(m=>m.id===id))return id;}
    const fallback=StageModels.models.find(m=>actor?m.actor:!m.actor);return fallback.id;
  }
  function action(ids){return ids.find(id=>StageActions.actions.some(a=>a.id===id))||'idle';}
  function starter(kind) {
    const stage=empty();const shots={blank:['空白摄影棚','新场景',5],greeting:['街角会面','走到约定的位置',5],dialogue:['桌边对话','问与答',6]};
    const [name,title,duration]=shots[kind]||shots.blank;
    const torso=model(['actor','adult','person','adult_male','man'],true);
    const actorB=model(['actor_b','adult_female','woman','actor_female','person_coat','adult','person'],true);
    if(kind==='greeting'){
      stage.objects.push(
        object(torso,'来访者',-2.25,-.15,art.apricot,{ry:-95,action:action(['walk']),keys:[
          {time:0,ease:'linear',x:-2.25,ry:-95,action:action(['walk'])},
          {time:2.25,ease:'smooth',x:-.35,ry:-95,action:action(['idle'])},
          {time:2.75,ease:'smooth',ry:-77,action:action(['wave'])},
          {time:4.5,ease:'smooth',ry:-82}]}),
        object(actorB,'等候的人',1.05,.26,art.teal,{ry:100,action:action(['idle']),keys:[
          {time:2.75,ease:'smooth',action:action(['nod','greet','wave'])}]}),
        object(model(['bench','sofa','chair']),'长椅',1.85,2.1,art.pale,{ry:174}),
        object(model(['tree','round_tree','plant']),'树',-2.4,2.7,art.leaf,{scale:.84}),
        object(model(['streetlight','street_lamp','lamp_post','floor_lamp']),'路灯',2.9,2.8,art.dark));
      stage.camera.keys=[{time:0,ease:'smooth',x:-.32,z:-.4,yaw:0,focal:32},{time:4.75,ease:'smooth',x:.18,z:.16,yaw:-1.8,focal:36}];
    }else if(kind==='dialogue'){
      stage.objects.push(
        object(torso,'提问的人',-.88,.04,art.apricot,{ry:-95,action:action(['sit']),keys:[{time:1.25,ease:'smooth',bodyLean:9,armR:20},{time:3,ease:'smooth',bodyLean:0,armR:0}]}),
        object(actorB,'听者',.88,.15,art.teal,{ry:100,action:action(['sit']),keys:[{time:3,ease:'smooth',headTilt:0},{time:3.4,ease:'smooth',headTilt:14},{time:3.85,ease:'smooth',headTilt:0}]}),
        object(model(['table','desk']),'桌子',0,.36,art.pale,{scale:.82}),
        object(model(['chair']),'左椅',-1.0,.04,art.dark,{ry:-95}),
        object(model(['chair']),'右椅',1.0,.15,art.dark,{ry:-95}));
      stage.camera.keys=[{time:0,ease:'smooth',focal:32},{time:5.75,ease:'smooth',focal:42,yaw:-3}];
    }
    const sh={id:uid(),title,scene:name,duration,script:'',action:'',reason:'',size:'full',position:'front',angle:'eye',space:'open',composition:'center',lens:'wide',focal:32,motion:'static',subjects:[],props:[],moves:[],stage};
    return {name,aspect:'16:9',script:'',shots:[sh]};
  }
  function cast(shot){
    const actors=(shot.subjects||[]).filter(a=>typeof a==='string'?a.trim():a?.name);
    if(!actors.length)return [];
    const m=model(['adult','person','actor','man'],true);
    return actors.map((a,i)=>{
      const raw=typeof a==='string'?{name:a}:a;
      const line=raw.pose || (actors.length===1||i===0?shot.script:'')||'';
      const preset=/跑|冲向|runs?/i.test(line)?'run':/走|进门|walk/i.test(line)?'walk':/坐|sit/i.test(line)?'sit':/挥手|招手|wave/i.test(line)?'wave':'idle';
      const x=Number.isFinite(raw.x)?raw.x:actors.length===1?0:(i-(actors.length-1)/2)*1.15;
      return object(m,raw.name,x,Number.isFinite(raw.z)?raw.z:(i%2)*.55,i%2?art.teal:art.apricot,{ry:actors.length===1?0:i%2?80:-80,action:action([preset])});
    });
  }
  window.StageScenes={starter,cast};
})();
