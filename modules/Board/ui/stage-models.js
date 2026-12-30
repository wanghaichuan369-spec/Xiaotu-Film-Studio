/* Low-poly, meter-scale blocking models shared by the viewport and the movie renderer. */
(() => {
  'use strict';
  const V=(x=0,y=0,z=0)=>({x,y,z});
  const add=(a,b)=>V(a.x+b.x,a.y+b.y,a.z+b.z);
  const sub=(a,b)=>V(a.x-b.x,a.y-b.y,a.z-b.z);
  const mul=(a,s)=>V(a.x*s,a.y*s,a.z*s);
  const dot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z;
  const cross=(a,b)=>V(a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x);
  const unit=a=>mul(a,1/(Math.hypot(a.x,a.y,a.z)||1));
  const mid=(a,b)=>mul(add(a,b),.5);
  const avg=points=>mul(points.reduce(add,V()),1/points.length);
  const colorCache=new Map();
  function rgb(hex){
    if(!colorCache.has(hex)){
      const n=parseInt(hex.slice(1),16);colorCache.set(hex,[(n>>16)&255,(n>>8)&255,n&255]);
    }
    return colorCache.get(hex);
  }
  function mix(a,b,t){
    const x=rgb(a),y=rgb(b);
    return '#'+x.map((v,k)=>Math.round(v+(y[k]-v)*t).toString(16).padStart(2,'0')).join('');
  }
  const zero=V(), TAU=Math.PI*2, radians=Math.PI/180;
  const unitLight=unit(V(-.35,.88,-.46));
  const rows=[], definitions=new Map(), staticCache=new Map();
  const timber='#b9885b',charcoal='#39444b',steel='#7d939c',pale='#e1d8be',glass='#7598a2',leaf='#7c9376',rubber='#354047',skin='#d6a57e';
  // Each convex primitive stores consistently outward face normals for culling and lighting.
  class Mesh {
    constructor(){this.faces=[];}
    face(points,color,inside){
      let n=unit(cross(sub(points[1],points[0]),sub(points[2],points[0])));
      if(!dot(n,n))return;
      if(dot(n,sub(avg(points),inside))<0)n=mul(n,-1);
      this.faces.push({points,n,color});
    }
    rings(rings,color){
      const center=avg(rings.flat());
      this.face(rings[0],color,center);
      for(let k=1;k<rings.length;k++){
        const a=rings[k-1],b=rings[k];
        for(let i=0;i<a.length;i++){
          const j=(i+1)%a.length;
          this.face([a[i],a[j],b[j],b[i]],color,center);
        }
      }
      this.face(rings[rings.length-1],color,center);
    }
    box(x,y,z,w,h,d,c){
      const ring=yy=>[V(x-w/2,yy,z-d/2),V(x+w/2,yy,z-d/2),V(x+w/2,yy,z+d/2),V(x-w/2,yy,z+d/2)];
      this.rings([ring(y),ring(y+h)],c);
    }
    bevel(x,y,z,w,h,d,r,c){
      r=Math.min(r,w*.24,d*.24,h*.32);
      const ring=(yy,w,d,r)=>[[ -w/2+r,-d/2],[w/2-r,-d/2],[w/2,-d/2+r],[w/2,d/2-r],[w/2-r,d/2],[-w/2+r,d/2],[-w/2,d/2-r],[-w/2,-d/2+r]].map(([a,b])=>V(x+a,yy,z+b));
      this.rings([ring(y,w-r,d-r,r*.5),ring(y+r*.5,w,d,r),ring(y+h-r*.5,w,d,r),ring(y+h,w-r,d-r,r*.5)],c);
    }
    tube(a,b,r0,r1,c,n=8,ratio=1){
      const axis=unit(sub(b,a));
      if(!dot(axis,axis))return;
      const u=unit(cross(axis,Math.abs(axis.y)<.9?V(0,1,0):V(0,0,1))),v=unit(cross(axis,u));
      const ring=(center,r)=>Array.from({length:n},(_,i)=>add(center,add(mul(u,r*Math.cos(i*TAU/n)),mul(v,ratio*r*Math.sin(i*TAU/n)))));
      this.rings([ring(a,Math.max(.0002,r0)),ring(b,Math.max(.0002,r1))],c);
    }
    cylinder(x,y,z,r0,r1,h,c,n=12){this.tube(V(x,y,z),V(x,y+h,z),r0,r1,c,n);}
    ball(x,y,z,rx,ry,rz,c,n=8,layers=5){
      const rings=Array.from({length:layers+1},(_,j)=>{
        const phi=-Math.PI/2+Math.PI*j/layers,lat=Math.max(.015,Math.cos(phi));
        return Array.from({length:n},(_,i)=>V(x+rx*lat*Math.cos(i*TAU/n),y+ry*Math.sin(phi),z+rz*lat*Math.sin(i*TAU/n)));
      });
      this.rings(rings,c);
    }
    plate(points,offset,c){this.rings([points,points.map(p=>add(p,offset))],c);}
    wheel(x,y,z,r,c){
      const ax=V(.08,0,0);
      this.tube(sub(V(x,y,z),ax),add(V(x,y,z),ax),r,r,rubber,14);
      const outer=V(x+Math.sign(x)*.082,y,z),tip=V(outer.x+Math.sign(x)*.015,y,z);
      this.tube(outer,tip,r*.52,r*.48,c,10);
    }
  }
  const register=(id,label,color,fn,actor=false)=>{const def={id,label,color,group:groupName,actor};rows.push(def);definitions.set(id,{def,fn});};
  const post=(m,x,y,z,h,r,c)=>m.cylinder(x,y,z,r,r,h,c,8);
  function legs(m,w,d,h,c,size=.075){
    for(const x of [-1,1])for(const z of [-1,1])m.box(x*(w-size)/2,0,z*(d-size)/2,size,h,size,c);
  }
  const beam=(m,a,b,r,c,r2=r)=>m.tube(V(...a),V(...b),r,r2,c,7);
  let groupName='家具';
  register('chair','靠背椅','#a77853',(m,c)=>{
    legs(m,.47,.47,.45,timber,.058);m.bevel(0,.43,0,.53,.075,.49,.035,c);
    for(const x of [-.198,.198])beam(m,[x,.45,.183],[x,.94,.23],.028,timber);
    m.bevel(0,.73,.222,.49,.215,.069,.025,c);
  });
  register('stool','圆凳','#bc8d63',(m,c)=>{
    for(let i=0;i<3;i++){
      const a=TAU*i/3;beam(m,[.25*Math.cos(a),0,.25*Math.sin(a)],[.16*Math.cos(a),.43,.16*Math.sin(a)],.035,timber);
    }
    m.cylinder(0,.43,0,.255,.26,.075,c,16);
  });
  register('table','方桌','#bf926d',(m,c)=>{legs(m,1.38,.78,.73,timber);m.bevel(0,.7,0,1.52,.09,.90,.036,c);});
  register('round_table','圆桌','#b38d6d',(m,c)=>{m.cylinder(0,0,0,.38,.25,.055,charcoal);post(m,0,.05,0,.68,.075,steel);m.cylinder(0,.72,0,.65,.65,.075,c,20);});
  register('bench','公园长椅','#a57e54',(m,c)=>{
    for(const x of [-.6,.6]){m.box(x,0,0,.10,.42,.48,charcoal);beam(m,[x,.33,.22],[x,.88,.29],.037,charcoal);}
    for(let i=0;i<4;i++)m.bevel(0,.42,-.2+i*.13,1.68,.07,.105,.015,c);
    for(let i=0;i<2;i++)m.bevel(0,.60+i*.14,.26+i*.02,1.68,.115,.074,.015,c);
  });
  register('sofa','双人沙发','#647f79',(m,c)=>{
    legs(m,1.65,.70,.13,timber,.09);m.bevel(0,.13,0,1.83,.31,.82,.09,mix(c,charcoal,.17));
    for(const x of [-.41,.41])m.bevel(x,.41,-.07,.78,.14,.61,.06,mix(c,pale,.11));
    for(const x of [-.85,.85])m.bevel(x,.34,0,.20,.33,.86,.065,c);
    m.bevel(0,.45,.323,1.65,.48,.22,.07,c);
  });
  register('armchair','单人扶手椅','#b8785b',(m,c)=>{
    legs(m,.73,.65,.18,timber,.09);m.bevel(0,.16,0,.82,.33,.75,.09,c);m.bevel(0,.45,-.09,.64,.14,.58,.055,mix(c,pale,.15));
    m.bevel(0,.4,.25,.81,.62,.18,.07,c);
    for(const x of [-.386,.386])m.bevel(x,.32,-.04,.15,.40,.65,.052,c);
  });
  register('bed','单人床','#8b9ead',(m,c)=>{
    legs(m,1.16,2.02,.30,timber,.09);m.box(0,.28,0,1.20,.16,2.12,timber);m.bevel(0,.43,0,1.18,.22,2.07,.09,pale);
    m.bevel(0,.62,-.27,1.18,.08,1.50,.03,c);m.bevel(0,.63,.72,.78,.16,.42,.065,'#dedac8');m.bevel(0,.38,1.04,1.22,.54,.10,.04,timber);
  });
  register('shelf','书架','#a57b55',(m,c)=>{
    for(const x of [-.54,.54])m.box(x,0,0,.075,1.87,.36,c);
    for(let i=0;i<5;i++)m.box(0,.025+i*.445,0,1.09,.055,.36,c);
    for(let row=0;row<4;row++)for(let i=0;i<3+(row%3);i++){
      const colours=['#71848a','#b56f53','#c4b18d','#687663'];
      m.box(-.435+i*.12,.085+row*.445,0,.095,.22+.035*((i+row)%4),.23,colours[(i+row)%4]);
    }
  });
  register('cabinet','矮柜','#849793',(m,c)=>{
    legs(m,1.12,.47,.11,timber,.075);m.bevel(0,.11,0,1.26,.72,.54,.027,c);
    for(const x of [-.302,.302]){m.box(x,.15,-.28,.58,.62,.032,mix(c,pale,.12));m.box(x*.34,.47,-.315,.028,.13,.02,charcoal);}
  });
  register('lamp','落地灯','#c9a86a',(m,c)=>{
    m.cylinder(0,0,0,.23,.19,.06,charcoal,16);post(m,0,.055,0,1.34,.023,steel);
    m.cylinder(0,1.24,0,.32,.15,.34,c,16);m.cylinder(0,1.57,0,.16,.13,.026,pale);
  });
  groupName='建筑';
  register('wall','墙板','#a8aea2',(m,c)=>{
    m.box(0,0,0,2.5,2.5,.16,c);m.box(0,0,-.091,2.5,.115,.026,mix(c,charcoal,.2));
  });
  register('door','门框','#a37e60',(m,c)=>{
    for(const x of [-.57,.57])m.box(x,0,0,.105,2.20,.23,c);
    m.box(0,2.12,0,1.25,.11,.23,c);
  });
  register('window','四格窗','#779394',(m,c)=>{
    for(const x of [-.72,0,.72])m.box(x,0,0,x===0?.042:.078,1.25,.12,c);
    for(const y of [0,.595,1.20])m.box(0,y,0,1.51,.055,.12,c);
    m.box(0,-.01,0,1.61,.07,.23,pale);
  });
  register('stairs','台阶','#a7a294',(m,c)=>{
    for(let i=0;i<5;i++)m.box(0,0,-.68+i*.34,1.35,.17*(i+1),.34,mix(c,pale,i*.025));
  });
  register('column','圆柱','#b8ad95',(m,c)=>{
    m.box(0,0,0,.71,.14,.71,c);m.cylinder(0,.14,0,.32,.25,.14,c,12);m.cylinder(0,.27,0,.225,.205,2.02,c,14);
    m.cylinder(0,2.28,0,.215,.32,.13,c,12);m.box(0,2.41,0,.71,.12,.71,c);
  });
  register('platform','舞台地台','#81908c',(m,c)=>{
    m.box(0,0,0,2.35,.27,1.54,mix(c,charcoal,.25));m.bevel(0,.265,0,2.42,.07,1.62,.024,c);
  });
  register('arch','拱门','#bcad92',(m,c)=>{
    for(const x of [-.84,.84]){m.box(x,0,0,.24,1.42,.37,c);m.box(x,0,0,.32,.14,.43,c);}
    const r=.84,t=.14,thick=.19;
    for(let i=0;i<10;i++){const a=Math.PI*i/10,b=Math.PI*(i+1)/10;
      m.plate([[r-t,a],[r+t,a],[r+t,b],[r-t,b]].map(([rr,k])=>V(rr*Math.cos(k),1.4+rr*Math.sin(k),-thick)),V(0,0,thick*2),mix(c,pale,(i%2)*.07));}
  });
  register('house','坡顶小屋','#c2ac8b',(m,c)=>{
    m.box(0,0,0,2.8,2.01,2.45,c);
    m.plate([V(-1.52,1.98,-1.34),V(1.52,1.98,-1.34),V(0,2.94,-1.34)],V(0,0,2.68),'#8c6755');
    m.box(-.54,0,-1.24,.62,1.45,.045,timber);
    for(const x of [.31,.71])m.box(x,.81,-1.245,.34,.54,.045,glass);
    m.box(.88,2.26,.52,.31,.52,.30,mix(c,charcoal,.22));
  });
  groupName='环境';
  register('tree','阔叶树','#7d9674',(m,c)=>{
    m.cylinder(0,0,0,.19,.12,1.65,timber,9);
    beam(m,[0,1.04,0],[-.44,1.76,-.1],.075,timber);beam(m,[0,1.13,0],[.40,1.81,.14],.07,timber);
    m.ball(-.37,2.07,-.1,.76,.70,.62,c,9,4);m.ball(.41,2.22,.07,.73,.76,.63,mix(c,pale,.10),9,4);m.ball(-.04,2.68,.07,.63,.63,.60,mix(c,pale,.17),9,4);
  });
  register('pine','松树','#638778',(m,c)=>{
    m.cylinder(0,0,0,.15,.075,1.72,timber);
    for(let i=0;i<3;i++)m.cylinder(0,.57+i*.64,0,.88-i*.17,.013,1.38-i*.13,mix(c,pale,i*.045),9);
  });
  register('plant','盆栽','#718f73',(m,c)=>{
    m.cylinder(0,.02,0,.16,.225,.35,'#b48568');m.cylinder(0,.33,0,.24,.24,.055,'#ba9272');
    for(let i=0;i<7;i++){
      const a=i*2.39,r=.22+(i%3)*.04,h=.79+(i%3)*.13;
      const st=V(Math.cos(a)*r,.63+(i%3)*.1,Math.sin(a)*r);
      m.tube(V(0,.37,0),st,.018,.012,'#647e60',5);
      m.ball(st.x,h,st.z,.145,.22,.14,mix(c,pale,(i%3)*.1),6,4);
    }
  });
  register('rock','岩石','#92938b',(m,c)=>{
    m.ball(0,.31,0,.72,.41,.54,c,7,4);m.ball(.48,.15,.19,.35,.23,.29,mix(c,pale,.08),6,3);
  });
  register('streetlight','路灯','#899898',(m,c)=>{
    m.cylinder(0,0,0,.15,.095,.32,charcoal);m.cylinder(0,.29,0,.07,.047,2.81,c,9);
    beam(m,[0,3.1,0],[.53,3.27,0],.043,c);m.bevel(.58,3.20,0,.39,.115,.20,.04,charcoal);m.box(.58,3.18,0,.32,.028,.16,pale);
  });
  groupName='交通';
  register('car','轿车','#729798',(m,c)=>{
    m.bevel(0,.26,0,1.64,.54,3.42,.17,c);
    const a=[V(-.74,.76,-.82),V(.74,.76,-.82),V(.74,.76,1.08),V(-.74,.76,1.08)],b=[V(-.56,1.27,-.35),V(.56,1.27,-.35),V(.56,1.27,.74),V(-.56,1.27,.74)];
    m.rings([a,b],glass);m.bevel(0,1.25,.19,1.2,.065,1.2,.024,c);
    for(const x of [-.79,.79])for(const z of [-1.08,1.06])m.wheel(x,.31,z,.31,'#b1b8b3');
    for(const x of [-.55,.55]){m.box(x,.48,-1.70,.30,.14,.052,'#e3d7ac');m.box(x,.48,1.70,.28,.13,.050,'#a76150');}
  });
  register('bus','巴士','#c99661',(m,c)=>{
    m.bevel(0,.37,0,1.97,1.78,4.90,.12,c);m.bevel(0,2.11,0,2.0,.1,4.9,.04,pale);
    m.box(0,1.10,-2.449,1.67,.80,.05,glass);
    for(const x of [-.984,.984])for(let i=0;i<5;i++)m.box(x,1.19,-1.78+i*.88,.04,.66,.74,glass);
    for(const x of [-.966,.966])for(const z of [-1.42,1.46])m.wheel(x,.36,z,.36,pale);
    for(const x of [-.72,.72])m.box(x,.63,-2.448,.21,.13,.065,pale);
  });
  register('bicycle','自行车','#b77257',(m,c)=>{
    for(const z of [-.66,.66]){
      for(let i=0;i<16;i++){const a=i*TAU/16,b=(i+1)*TAU/16,p=V(0,.36+.34*Math.sin(a),z+.34*Math.cos(a)),q=V(0,.36+.34*Math.sin(b),z+.34*Math.cos(b));
        m.tube(p,q,.033,.033,rubber,5);if(i%4===0)m.tube(V(0,.36,z),p,.011,.011,steel,4);}
    }
    const a=[0,.37,.65],b=[0,.28,-.02],d=[0,.81,.18],e=[0,.79,-.43],f=[0,.35,-.65];
    for(const [i,j] of [[a,b],[a,d],[b,d],[d,e],[e,b],[f,e]])beam(m,i,j,.027,c);
    beam(m,d,[0,.91,.20],.024,steel);m.bevel(0,.90,.20,.15,.065,.27,.025,charcoal);
    beam(m,e,[0,1.04,-.5],.021,steel);beam(m,[-.23,1.04,-.5],[.23,1.04,-.5],.024,charcoal);
  });
  register('cart','手推平板车','#7f9994',(m,c)=>{
    m.box(0,.19,0,.82,.085,1.34,c);
    for(const x of [-.33,.33])for(const z of [-.53,.53])m.wheel(x,.12,z,.11,steel);
    for(const x of [-.31,.31])beam(m,[x,.26,.55],[x,.96,.55],.03,steel);
    beam(m,[-.31,.96,.55],[.31,.96,.55],.035,charcoal);
  });
  groupName='摄影器材';
  function tripod(m,h,c){
    for(let i=0;i<3;i++){
      const a=i*TAU/3;
      beam(m,[.44*Math.sin(a),.02,.44*Math.cos(a)],[.04*Math.sin(a),h,.04*Math.cos(a)],.034,c);
    }
    m.cylinder(0,h-.045,0,.095,.085,.095,charcoal);
  }
  register('camera','摄影机','#61737c',(m,c)=>{
    tripod(m,1.22,steel);m.bevel(0,1.22,0,.38,.275,.42,.033,c);
    m.tube(V(0,1.357,-.17),V(0,1.357,-.42),.102,.119,charcoal,12);
    m.tube(V(0,1.357,-.42),V(0,1.357,-.432),.096,.090,glass,12);
    for(const z of [-.12,.12])m.tube(V(-.054,1.60,z),V(.054,1.60,z),.125,.125,charcoal,12);
    m.box(.22,1.33,.06,.09,.12,.20,charcoal);
  });
  register('spotlight','聚光灯','#85949a',(m,c)=>{
    tripod(m,.94,steel);post(m,0,.93,0,.42,.037,steel);
    m.tube(V(0,1.41,.21),V(0,1.41,-.21),.16,.215,c,12);
    m.tube(V(0,1.41,-.22),V(0,1.41,-.24),.197,.19,'#ecdcaf',12);
    for(const side of [-1,1])m.plate([V(side*.15,1.23,-.227),V(side*.15,1.59,-.227),V(side*.29,1.61,-.37),V(side*.29,1.21,-.37)],V(.008,0,0),charcoal);
  });
  register('softbox','柔光箱','#819195',(m,c)=>{
    tripod(m,1.13,steel);post(m,0,1.1,0,.40,.033,steel);
    const ring=(z,w,h)=>[V(-w/2,1.51-h/2,z),V(w/2,1.51-h/2,z),V(w/2,1.51+h/2,z),V(-w/2,1.51+h/2,z)];
    m.rings([ring(.26,.16,.20),ring(-.16,.85,.77)],c);m.box(0,1.136,-.171,.83,.747,.018,'#e9e2ca');
  });
  register('reflector','反光板','#d2c9aa',(m,c)=>{
    tripod(m,.88,steel);post(m,0,.86,0,.43,.028,steel);
    m.tube(V(0,1.44,.035),V(0,1.44,-.035),.49,.49,charcoal,20);
    m.tube(V(0,1.44,-.04),V(0,1.44,-.052),.465,.465,c,20);
  });
  register('slate','场记板','#596970',(m,c)=>{
    m.bevel(0,.018,0,.56,.37,.051,.014,c);
    m.box(0,.389,0,.56,.07,.056,charcoal);
    for(let i=0;i<5;i++)m.plate([V(-.24+i*.107,.395,-.030),V(-.185+i*.107,.395,-.030),V(-.14+i*.107,.449,-.030),V(-.194+i*.107,.449,-.030)],V(0,0,-.002),pale);
    for(const y of [.13,.22,.31])m.box(0,y,-.029,.49,.007,.006,pale);
  });
  groupName='日常道具';
  register('crate','木箱','#ac805a',(m,c)=>{
    m.box(0,.015,0,.71,.61,.58,c);
    for(const x of [-.31,.31])for(const z of [-.296,.296])m.box(x,0,z,.065,.645,.036,mix(c,pale,.20));
    for(const z of [-.302,.302])for(const y of [.03,.55])m.box(0,y,z,.66,.068,.031,mix(c,pale,.17));
    for(const z of [-.323,.323])beam(m,[-.274,.10,z],[.274,.52,z],.025,mix(c,pale,.14));
  });
  register('suitcase','手提箱','#ad7c59',(m,c)=>{
    m.bevel(0,.015,0,.65,.46,.24,.055,c);
    for(const x of [-.21,.21])m.bevel(x,.015,0,.045,.47,.247,.014,mix(c,charcoal,.44));
    for(const x of [-.105,.105])post(m,x,.465,0,.065,.015,charcoal);
    beam(m,[-.105,.53,0],[.105,.53,0],.019,charcoal);
  });
  register('bottle','水瓶','#72999d',(m,c)=>{
    m.cylinder(0,0,0,.072,.075,.21,c);m.cylinder(0,.21,0,.075,.034,.067,c);
    m.cylinder(0,.275,0,.034,.033,.05,c);m.cylinder(0,.322,0,.038,.038,.034,charcoal);
  });
  register('book','书本','#af795e',(m,c)=>{
    m.bevel(0,0,0,.27,.018,.38,.006,c);m.box(0,.018,.006,.254,.052,.355,pale);m.bevel(0,.07,0,.27,.016,.38,.006,c);m.box(-.128,.013,0,.021,.06,.365,c);
  });
  register('mug','马克杯','#ad997c',(m,c)=>{
    m.cylinder(0,0,0,.088,.104,.17,c,14);m.cylinder(0,.168,0,.091,.093,.003,'#685a50',14);
    for(let i=0;i<7;i++){const a=-Math.PI/2+i*Math.PI/7,b=a+Math.PI/7;
      beam(m,[.084+.072*Math.cos(a),.092+.056*Math.sin(a),0],[.084+.072*Math.cos(b),.092+.056*Math.sin(b),0],.013,c);}
  });
  register('clock','台钟','#92a499',(m,c)=>{
    m.bevel(0,0,0,.27,.065,.13,.017,charcoal);m.tube(V(0,.18,.06),V(0,.18,-.06),.145,.145,c,18);
    m.tube(V(0,.18,-.062),V(0,.18,-.065),.125,.125,pale,18);
    beam(m,[0,.18,-.071],[.067,.246,-.071],.006,charcoal);beam(m,[0,.18,-.071],[-.054,.20,-.071],.007,charcoal);
  });
  register('ticket','纸票','#d6b398',(m,c)=>{
    m.box(0,0,0,.24,.004,.105,c);
    m.box(-.015,.004,-.021,.16,.001,.008,charcoal);
    for(let i=0;i<9;i++)m.box(-.090+i*.014,.004,.025,.006+(i%3)*.001,.001,.022,charcoal);
    for(let i=0;i<4;i++)m.box(.076,.004,-.042+i*.025,.002,.001,.011,timber);
  });
  register('key','钥匙','#c5a464',(m,c)=>{
    for(let i=0;i<12;i++){
      const a=i*TAU/12,b=(i+1)*TAU/12;
      beam(m,[-.059+.034*Math.cos(a),.011,.034*Math.sin(a)],[-.059+.034*Math.cos(b),.011,.034*Math.sin(b)],.008,c);
    }
    m.box(.030,.004,0,.115,.014,.014,c);m.box(.061,.003,.010,.014,.015,.031,c);m.box(.082,.003,.007,.009,.015,.023,c);
  });
  register('umbrella','收拢的雨伞','#698b8c',(m,c)=>{
    m.cylinder(0,.035,0,.018,.081,.56,c,10);m.cylinder(0,.595,0,.081,.022,.047,c,10);
    m.cylinder(0,0,0,.011,.012,.055,charcoal,6);post(m,0,.626,0,.12,.014,timber);
    for(let i=0;i<7;i++){const a=Math.PI+i*Math.PI/7,b=a+Math.PI/7;
      beam(m,[.045+.045*Math.cos(a),.75-.045*Math.sin(a),0],[.045+.045*Math.cos(b),.75-.045*Math.sin(b),0],.014,timber);}
  });
  register('coat','挂起的外套','#8a9e9a',(m,c)=>{
    const contour=[[-.20,.77],[-.096,.82],[-.052,.84],[.06,.84],[.095,.81],[.20,.76],[.31,.31],[.235,.27],[.135,.55],[.149,.02],[.024,0],[-.021,.021],[-.143,0],[-.134,.53],[-.239,.28],[-.302,.33]];
    // Convex torso and sleeves overlap to preserve a readable coat silhouette from both sides.
    m.plate(contour.slice(0,6).map(([x,y])=>V(x,y,0)).concat([V(.14,.02,0),V(-.14,.02,0)]),V(0,0,.06),c);
    for(const i of [-1,1])m.tube(V(i*.167,.751,.03),V(i*.272,.31,.015),.066,.042,c,7);
    m.box(-.006,.09,-.007,.012,.63,.012,mix(c,charcoal,.37));
    m.tube(V(0,.82,.03),V(0,.90,.03),.009,.009,steel,6);
  });
  groupName='基础体';
  register('cube','立方体','#82a39d',(m,c)=>m.box(0,0,0,1,1,1,c));
  register('sphere','球体','#c5a17c',(m,c)=>m.ball(0,.50,0,.50,.50,.50,c,14,8));
  register('cylinder','圆柱体','#8aa0ae',(m,c)=>m.cylinder(0,0,0,.45,.45,1,c,18));
  register('cone','圆锥体','#bd917e',(m,c)=>m.cylinder(0,0,0,.53,.002,1.1,c,20));
  register('wedge','斜坡体','#96a095',(m,c)=>m.plate([V(-.6,0,-.53),V(-.6,0,.53),V(-.6,.7,.53)],V(1.2,0,0),c));
  register('plane','地面板','#9fa69a',(m,c)=>m.box(0,0,0,2,.035,2,c));

  const neutral=()=>{
    const r={pelvis:V(0,.94,0),chest:V(0,1.32,0),neck:V(0,1.53,0),head:V(0,1.66,0),nose:V(0,1.66,.112)};
    for(const [s,k] of [['left',1],['right',-1]]){
      const p=(name,x,y,z)=>r[s+name]=V(k*x,y,z);
      p('Shoulder',.194,1.414,0);p('Elbow',.249,1.14,.018);p('Wrist',.251,.91,.043);p('Hand',.25,.85,.049);
      p('Hip',.104,.93,0);p('Knee',.108,.51,.015);p('Ankle',.115,.095,-.01);p('Foot',.115,.055,.13);
    }
    return r;
  };
  // A profile is built in the joint's own coordinates so roll, bowing, and turns move the costume too.
  function performer(mesh,color,variant,pose){
    const joints=pose||neutral(),j={};
    const child=variant==='child',senior=variant==='senior',two=variant==='actor_b',dummy=variant==='figure';
    const height=child?.73:senior?.94:two?.975:1,shoulder=child?.94:two?.88:1;
    for(const [name,p] of Object.entries(joints)){
      if(p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z))j[name]=V(p.x*height*shoulder,p.y*height,-p.z*height);
    }
    if(!j.leftElbow||!j.head)return;
    const matSkin=dummy?mix(color,pale,.37):two?'#c99777':senior?'#b98869':skin;
    const pants=dummy?mix(color,charcoal,.18):mix('#39474f',color,.14);
    const shoes=dummy?mix(color,charcoal,.31):'#384148';
    const b=unit(sub(j.leftShoulder,j.rightShoulder)),up=unit(sub(j.chest,j.pelvis)),front=unit(cross(up,b));
    const neck=j.neck||mid(j.leftShoulder,j.rightShoulder);
    const waist=add(j.pelvis,mul(up,.095*height)),shoulders=mid(j.leftShoulder,j.rightShoulder);
    function ovalAt(p,xRadius,zRadius,upAxis=up,leftAxis=b,frontAxis=front){
      return Array.from({length:8},(_,i)=>{const a=i*TAU/8;return add(p,add(mul(leftAxis,xRadius*height*Math.cos(a)),mul(frontAxis,zRadius*height*Math.sin(a))));});
    }
    mesh.rings([ovalAt(add(j.pelvis,mul(up,-.069*height)),.16,.116),ovalAt(waist,.136,.11)],pants);
    mesh.rings([ovalAt(add(j.pelvis,mul(up,.035*height)),two?.18:.16,.12),ovalAt(add(waist,mul(up,.07*height)),.144,.108),ovalAt(j.chest,.184*shoulder,.134),ovalAt(shoulders,.196*shoulder,.114),ovalAt(neck,.074,.075)],color);
    const collar=add(neck,mul(up,-.057*height));
    mesh.rings([ovalAt(collar,.091,.083),ovalAt(add(collar,mul(up,.032*height)),.074,.074)],mix(color,pale,.48));
    const face=j.head,faceDelta=sub(j.nose||add(face,front),face);
    const f=unit(faceDelta),headLeft=unit(cross(up,f)),headUp=unit(cross(f,headLeft));
    const fw=dot(headLeft,b)<0?mul(headLeft,-1):headLeft;
    const gu=dot(headUp,up)<0?mul(headUp,-1):headUp;
    const headFactor=child?1.12:1;
    const ring=(dy,rx,rz)=>ovalAt(add(face,mul(gu,dy*height*headFactor)),rx*headFactor,rz*headFactor,gu,fw,f);
    mesh.tube(collar,face,.058*height,.059*height,matSkin,8);
    mesh.rings([ring(-.12,.049,.06),ring(-.076,.085,.091),ring(.011,.112,.105),ring(.079,.104,.099),ring(.119,.052,.047)],matSkin);
    if(!dummy){
      const hair=senior?'#aead9e':child?'#69534a':two?'#504940':'#524c45';
      mesh.rings([ring(.042,.112,.105),ring(.090,.108,.104),ring(.126,.077,.069),ring(.136,.038,.033)],hair);
      if(two){
        const back=add(add(face,mul(f,-.077*height)),mul(gu,-.037*height));
        mesh.ball(back.x,back.y,back.z,.101*height,.118*height,.085*height,hair,7,4);
      }
      const noseEnd=add(add(face,mul(f,.115*height*headFactor)),mul(gu,-.014*height));
      mesh.tube(add(face,mul(f,.071*height)),noseEnd,.025*height,.014*height,matSkin,6);
      for(const s of [-1,1]){
        const eye=add(add(add(face,mul(f,.096*height*headFactor)),mul(fw,s*.040*height)),mul(gu,.01*height));
        mesh.ball(eye.x,eye.y,eye.z,.008*height,.007*height,.008*height,'#414343',5,2);
      }
      const line0=add(j.chest,mul(front,.137*height)),line1=add(waist,mul(front,.11*height));
      mesh.tube(line0,line1,.007*height,.006*height,mix(color,charcoal,.44),4);
    }
    for(const side of ['left','right']){
      const joint=n=>j[side+n],s=joint('Shoulder'),e=joint('Elbow'),w=joint('Wrist'),h=joint('Hand'),hip=joint('Hip'),k=joint('Knee'),a=joint('Ankle'),foot=joint('Foot');
      const tube=(a,b,r,t,c)=>mesh.tube(a,b,r*height,t*height,c,7);
      tube(s,e,.080,.059,color);tube(e,w,.060,.038,dummy?color:mix(color,pale,.09));
      tube(w,h,.036,.041,matSkin);mesh.ball(h.x,h.y,h.z,.042*height,.052*height,.040*height,matSkin,7,3);
      tube(hip,k,.101,.068,pants);tube(k,a,.068,.045,pants);
      tube(a,foot,.059,.057,shoes);
      const toe=add(foot,mul(unit(sub(foot,a)),.035*height));mesh.ball(toe.x,toe.y,toe.z,.061*height,.032*height,.069*height,shoes,7,3);
      if(dummy)for(const [jointPos,r] of [[e,.054],[k,.062],[s,.066]]){
        mesh.ball(jointPos.x,jointPos.y,jointPos.z,r*height,r*height,r*height,mix(color,charcoal,.28),7,3);
      }
    }
  }
  groupName='人物';
  for(const [id,label,c] of [['actor','演员 · 夹克','#8a9f9a'],['actor_b','演员 · 短外套','#aa7768'],['child','儿童','#d0a65d'],['senior','年长人物','#898ba1'],['figure','素体人偶','#bba98d']]){
    register(id,label,c,(m,col,pose)=>performer(m,col,id,pose),true);
  }
  function make(id,color,pose){
    const entry=definitions.get(id);if(!entry)return [];
    const c=/^#[a-f\d]{6}$/i.test(color||'')?color:entry.def.color;
    const key=id+c;if(!pose&&staticCache.has(key))return staticCache.get(key);
    const mesh=new Mesh();entry.fn(mesh,c,pose);
    if(!pose){if(staticCache.size>512)staticCache.clear();staticCache.set(key,mesh.faces);}
    return mesh.faces;
  }
  for(const row of rows){
    const all=make(row.id,row.color).flatMap(f=>f.points);
    const bound=k=>[Math.min(...all.map(p=>p[k])),Math.max(...all.map(p=>p[k]))];
    const [x0,x1]=bound('x'),[y0,y1]=bound('y'),[z0,z1]=bound('z');
    Object.assign(row,{width:x1-x0,height:y1-y0,depth:z1-z0,pivot:V((x0+x1)/2,(y0+y1)/2,(z0+z1)/2)});
  }
  rows.sort((a,b)=>(b.actor?1:0)-(a.actor?1:0));
  function transform(o){
    const angle=n=>(Number(n)||0)*radians;
    const x=angle(o.rx),y=angle(o.ry),z=angle(o.rz),cx=Math.cos(x),sx=Math.sin(x),cy=Math.cos(y),sy=Math.sin(y),cz=Math.cos(z),sz=Math.sin(z);
    const scale=Math.min(50,Math.max(.012,Number(o.scale)||1)),base=V(Number(o.x)||0,Number(o.y)||0,Number(o.z)||0);
    function rotate(p){
      const a=p.y*cx-p.z*sx,b=p.y*sx+p.z*cx,c=p.x*cy+b*sy;
      return V(c*cz-a*sz,c*sz+a*cz,-p.x*sy+b*cy);
    }
    return {rotate,point:p=>add(base,mul(rotate(p),scale))};
  }
  const shades=new Map();
  function shade(c,n){
    const lit=dot(n,unitLight),key=Math.round(lit*31),ck=c+key;
    if(!shades.has(ck)){if(shades.size>16000)shades.clear();shades.set(ck,key>=0?mix(c,'#fff3d7',key/31*.22):mix(c,'#273841',Math.min(.44,-key/31*.4)));}
    return shades.get(ck);
  }
  function paintObject(o,seconds,camPos,polygon,source=null){
    if(o.visible===false||!definitions.has(o.model))return;
    const def=definitions.get(o.model).def,t=transform(o);
    let pose=null;
    if(def.actor&&window.StageActions){
      pose=window.Gait?.pose(source,o,seconds)||StageActions.pose(o.action||'idle',o.motionTime??o.actionTime??seconds,o.motionTime!=null?1:(o.speed??1),o.phase||0);
      if(window.StagePose)pose=StagePose.apply(pose,o);
    }
    const faces=make(o.model,o.color,pose);
    for(const face of faces){
      const n=t.rotate(face.n),point=t.point(face.points[0]);
      if(dot(n,sub(camPos,point))<=0)continue;
      const vertices=face.points.map(t.point);
      polygon(vertices,shade(face.color,n));
    }
  }
  function thumb(canvas,model){
    const id=typeof model==='string'?model:model.model||model.id;const def=definitions.get(id)?.def;
    if(!def)return;
    const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height,center=def.pivot;
    const front=unit(V(-.53,-.27,.81)),right=unit(cross(V(0,1,0),front)),up=unit(cross(front,right));
    const pr=p=>{const v=sub(p,center);return {x:dot(v,right),y:-dot(v,up),z:dot(v,front)};};
    const faces=make(id,typeof model==='object'?model.color:def.color);
    const cam=mul(front,-100),polygons=[];
    let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
    for(const face of faces){
      if(dot(face.n,cam)<0)continue;
      const points=face.points.map(pr);for(const p of points){x0=Math.min(x0,p.x);y0=Math.min(y0,p.y);x1=Math.max(x1,p.x);y1=Math.max(y1,p.y);}
      polygons.push({points,depth:points.reduce((v,p)=>v+p.z,0)/points.length,fill:shade(face.color,face.n)});
    }
    const scale=Math.min(w*.82/(x1-x0||1),h*.79/(y1-y0||1)),xc=(x0+x1)/2,yc=(y0+y1)/2;
    ctx.clearRect(0,0,w,h);ctx.fillStyle='rgba(125,147,144,.11)';ctx.beginPath();ctx.ellipse(w*.5,h*.88,Math.min(w*.36,Math.max(w*.09,(x1-x0)*scale*.48)),h*.035,0,0,TAU);ctx.fill();
    ctx.lineJoin='round';ctx.lineWidth=.45;
    for(const p of polygons.sort((a,b)=>b.depth-a.depth)){
      ctx.beginPath();p.points.forEach((v,i)=>ctx[i?'lineTo':'moveTo'](w*.5+(v.x-xc)*scale,h*.47+(v.y-yc)*scale));ctx.closePath();
      ctx.fillStyle=p.fill;ctx.strokeStyle=p.fill;ctx.fill();ctx.stroke();
    }
  }
  window.StageModels={models:rows,thumb,paintObject};
})();
