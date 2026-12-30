/* Select examples by what the shot depicts and by what each source actually documents. */
(() => {
  "use strict";

  // Keys used in text may be Chinese or English. Expressions on the right describe
  // the reference itself, rather than the exercise proposed for that reference.
  const motifs = [
    ["车站与列车", /车站|站台|进站|列车|火车|月台|train station|platform|locomotive|railway|\btrain\b/i, /车站|站台|列车|火车|电车|轨道/],
    ["车内人物", /车厢|驾驶座|驾驶室|副驾驶|前排|后座|后排|车里|车内|车中|passenger seat|back seat|inside (?:the )?car|car interior/i, /车厢|车中|座椅之间|前后座|火车座椅/],
    ["楼梯与高差", /楼梯|台阶|上楼|下楼|塔楼|楼上|楼下|stairs?|stairwell|staircase/i, /楼梯|台阶|上楼|下楼|上下层/],
    ["走廊与转角", /走廊|长廊|转角|过道|过廊|酒店走道|corridor|hallway/i, /走廊|通道|过道/],
    ["门窗与遮挡", /窗框|门框|门后|门缝|门口|门槛|门边|门洞|穿过.*门|doorway|doorframe|window frame|threshold/i, /门框|柱子|门或墙边|尖拱窗|倾斜窗框|受阻视线/],
    ["海岸与水面", /海面|海岸|海边|水边|沙滩|海滩|浪中|海浪|beach|shore|ocean/i, /海边|海中|海滩|水边|浪中/],
    ["泳池和水下空间", /泳池|游泳池|水下|pool|underwater/i, /泳池|水面进入水下/],
    ["办公室与桌阵", /办公室|办公楼|办公桌|桌阵|格子间|cubicle|office/i, /办公室|桌阵|办公桌/],
    ["树林中的路线", /树林|林中|丛林|森林|树影|森林小径|forest|woods?|woodland/i, /树林|树叶|林中|林木|林间/],
    ["街道与人流", /街道|街头|街口|路口|闹市|人行道|马路|街边|street|sidewalk|intersection/i, /街道|街区|城市与街景|车辆和步行者|街角/],
    ["集体行动", /人群|群眾|群众|成群|众人|队列|队伍|群像|涌入|人潮|crowd|procession|queue/i, /人群|群像|集体|队列|旅客|密集/],
    ["桌边关系", /桌旁|餐桌|饭桌|围桌|宴席|饭馆|花楼|table|banquet|dining/i, /桌椅|花楼|桌阵|餐厅/],
    ["建筑尺度", /宫殿|城墙|神殿|大殿|广场|大厅|厂房|建筑群|palace|temple|plaza|factory/i, /建筑尺度|城的整体|大厅|广场|现代建筑|神殿|钢铁桥梁/],
    ["桥上的空间", /桥上|桥下|大桥|桥面|桥头|桥梁|bridge/i, /桥梁|桥面|为桥和列车/],
    ["舞台与表演", /跳舞|舞蹈|舞台|起舞|舞者|ballet|danc(?:e|ing)|stage performance/i, /舞蹈|起舞|舞台结构|舞台式对称/],
    ["剪影与反射", /剪影|倒影|玻璃|镜面|反光|逆光|镜中|silhouette|reflection|mirror/i, /剪影|反射|幕墙|玻璃/],
    ["面部与目光", /眼神|眼睛|面孔|脸颊|脸庞|泪水|凝视|面部|瞳孔|gazes?|tears?|eyes?|face close/i, /面孔|眼睛|眼神|凝视|脸上|面部/],
    ["机械与道具", /机械|齿轮|机轮|车轮|仪表|钟面|机床|转盘|clock face|gearwheel|machinery/i, /机械|轮盘|钟面|钟盘/],
    ["角色擦肩", /擦肩|错身|相遇|擦身|错开|pass each other|cross paths/i, /相遇|错开|接近与错开/],
    ["双人谈话", /对话|谈话|对坐|询问|交谈|问道|对白|conversation|talks? to|asks?/i, /谈话|陌生人|两位乘客|交谈/],
    ["奔跑与追随", /奔跑|飞奔|跑向|跑到|追赶|追上|追着|冲出|冲向|跑过|sprint|runs?|running|chases?/i, /跑到|跟拍转定格|跟随走廊|沿两名传令兵/],
    ["物件的视觉呼应", /呼应|并置|蒙太奇|图形匹配|重复.{0,4}形状|意象|montage|match cut/i, /并置|联想蒙太奇|视觉母题|几何节奏/],
  ];
  // [field, template IDs, evidence in the case, explanation]
  const framing = [
    ["size","extreme_wide wide",/建筑尺度|群像|整体视野|城市与街景|开阔沙地|车沿站台|巨型雕像/,"远景中的人物与环境"],
    ["size","full cowboy",/身体与裙摆|人物调度|动作设计|全身|纵深调度|群像/,"全身动作和走位"],
    ["size","medium medium_close",/双人镜头|两位陌生人|相遇|交谈|两位乘客|谈话/,"中近距离的人物关系"],
    ["size","close",/特写与面孔|近景|脸上|面孔的正面|近处和远处/,"脸部与近景构图"],
    ["size","extreme_close detail",/眼睛特写|物体特写|局部特写|石狮特写|钟面/,"局部细节的画幅"],
    ["position","overhead high_mount",/高角度与俯拍|俯视|高处或建筑上/,"自高处观察的位置"],
    ["position","low",/低机位|低位/,"贴近地面的机位"],
    ["position","pov",/向下望|窥看|摄影机与拍摄者|眼睛特写/,"角色所见的视点"],
    ["position","vehicle inside_object",/车厢|车中|座椅之间|火车座椅/,"受限空间里的机位"],
    ["position","doorframe observer",/门框|框中框|受阻视线|窗框/,"通过前景边缘观察"],
    ["position","rear rear_three_quarter",/向前|跟随走廊|走过夜总会|连续陪伴|持续陪伴/,"从身后跟随的关系"],
    ["angle","top high canted_high",/俯视|俯拍|向下望|高处或建筑上/,"俯拍的上下关系"],
    ["angle","low worm",/低位|低机位/,"降低观察高度"],
    ["angle","dutch canted_low canted_high",/倾斜|透视被故意扭曲|滚转/,"倾斜的空间轴线"],
    ["space","depth layered_planes",/纵深|深焦|分层|前后座/,"前后景层次"],
    ["space","corridor axis_path",/走廊|轨道|路线接续|房间交接/,"单一路线的进出方向"],
    ["space","two_shot axis_pair",/双人镜头|两位陌生人|乘客的谈话|车中与三位|面对面|不同乘客/,"两个人的位置关系"],
    ["space","tabletop",/桌阵|桌椅|花楼/,"桌边空间"],
    ["space","group triangle",/群像|集体|队列|极度拥挤|密集的人群/,"多人调度"],
    ["space","threshold foreground",/门框|受阻视线|门或墙边|倾斜窗框/,"前景遮挡与揭示"],
    ["space","separate offscreen",/画外空间|画框之外|受阻视线/,"画外与被遮挡的信息"],
    ["space","open",/广场|海滩|沙地|户外|城市与街景|整体视野/,"开放空间的尺度"],
    ["space","vertical",/台阶|楼梯|垂直下降|上下层|俯视/,"不同高度的联系"],
    ["space","reflection",/反射|玻璃/,"反射中的人物位置"],
    ["composition","symmetry center",/对称|中心构图|正面造型|中央/,"中心轴与画面重心"],
    ["composition","diagonal leading",/对角线|引导线|台阶斜线|钢梁|轨道向前/,"引导视线的线条"],
    ["composition","frame",/框中框|门框|倾斜窗框|座椅的空隙/,"画框内的第二重边界"],
    ["composition","negative eyeroom",/负空间|开阔沙地|空白背景/,"画面的留白"],
    ["composition","depth layer",/纵深|深焦|分层|层次/,"画面的前后层次"],
    ["composition","silhouette",/剪影|轮廓光/,"用轮廓表现人物"],
    ["composition","pattern",/队列|网格|几何节奏|重复的单元/,"重复图形的节奏"],
    ["composition","tight",/局部特写|眼睛特写|物体特写|极度拥挤/,"局部占满画幅"],
    ["lens","deep_focus split_diopter",/深焦|前后景同时清晰/,"深焦的空间组织"],
    ["lens","shallow_focus portrait",/浅景深|柔光与浅景深/,"浅景深中的面部"],
    ["cut","match_graphic",/并置|联想蒙太奇|视觉母题/,"相邻镜头的形状联系"],
    ["cut","hold",/定格|持续运动中|连续长镜头/,"在一个画面中持续观察"],
  ];
  const camera = [
    ["chase follow_side lead pass_by reverse_track",/跟拍|跟随|持续陪伴|跟人物走过/,"跟拍路线"],
    ["track_left track_right slide_diagonal counter_pan",/短横移|横向跟拍|横移改变|移动摄影与环境揭示/,"横移产生的空间变化"],
    ["boom_up boom_down crane_up crane_down rise_reveal",/垂直下降|升降与移动|摇臂贴近/,"升降中的空间交接"],
    ["reverse_dolly_zoom dolly_zoom",/推焦距同步|拉轨与推焦距|后退并同步加长焦距/,"移动机位与焦距的配合"],
    ["roll_cw roll_ccw",/滚转|可旋转的走廊/,"地平线与人物的相对转动"],
    ["orbit orbit_left half_orbit full_orbit",/整圈环绕|弧线移动|绕着人物/,"环绕时四周背景的交替"],
    ["rack rack_near",/移焦|焦点移动|虚焦中/,"前后景交替清晰的时机"],
    ["whip_left whip_right",/甩摇/,"快速转向前后的停点"],
    ["handheld walking",/手持与反应|手持摄影/,"手持的反应式构图"],
    ["steadicam",/稳定器|斯坦尼康|连续长镜头与房间交接/,"稳定跟随与转向"],
    ["pan_left pan_right pan_survey",/再构图|转移视线|双轴移动与接力/,"在人物之间转移视线"],
    ["push creep pull zoom_in zoom_out snap_zoom",/摇臂贴近|短横移|变焦和重新取景|拉轨与推焦距/,"取景范围的改变"],
  ];
  const fieldGroup = {size:"sizes",position:"positions",angle:"angles",space:"spaces",composition:"compositions",lens:"lenses",cut:"cuts"};
  const distinctive = "三轮车 站台 火车头 钟面 楼梯井 眼睛 树冠 轨道 台阶 泳池 海滩 海边 海中 餐桌 车厢 办公室 桌阵 车站 楼顶 宫殿 玻璃 幕墙 树林 摄影机鞠躬 服装 帽子 舞台 走廊 浪中 窗框 车轮 水面 图书馆 桥梁 城墙 座椅 剪影 镜面".split(" ");
  const matchesId = (list,id) => !!id && list.split(" ").includes(id);

  function rank(shot, history, templates = {}) {
    if (!shot || !Array.isArray(history)) return [];
    const narrative = [shot.scene, shot.title, shot.script, shot.environment, ...(Array.isArray(shot.props) ? shot.props : [])].filter(Boolean).join(" ");
    // For manually created shots the action field often holds the only scene text.
    const story = narrative + " " + (shot.action || "");
    const activeMotifs = motifs.filter(([, trigger]) => trigger.test(story));
    const fieldRules = framing.filter(([field, ids]) => matchesId(ids, shot[field]));
    const custom = Array.isArray(shot.moves) ? shot.moves.map(s => typeof s==="string" ? s : s?.id).filter(Boolean) : [];
    const movement = new Set(custom.length ? custom : [shot.motion]);
    const presets = templates?.motions || globalThis.BoardRender?.motions || [];
    for (const id of [...movement]) {
      const steps = presets.find?.(x=>x.id===id)?.steps;
      if (steps) for (const part of steps.flat()) movement.add(part);
    }
    const moving = camera.filter(([ids]) => [...movement].some(id => matchesId(ids,id)));
    const labels = {};
    for (const [field, group] of Object.entries(fieldGroup)) labels[field] = templates?.[group]?.find?.(x=>x.id===shot[field])?.label;
    let scored = history.map((item,order) => {
      const evidence = [item.title,item.technique,item.description].join(" ");
      let score = 0;
      const reasons = [];
      const add = (points, reason) => { score += points; reasons.push({points,reason}); };
      for (const [label,, refPattern] of activeMotifs) if (refPattern.test(evidence)) add(11,"同样涉及"+label);
      const particulars=distinctive.filter(word=>narrative.includes(word) && evidence.includes(word));
      if (particulars.length) add(15+Math.min(8,(particulars.length-1)*4),"画面也包含"+particulars.slice(0,2).join("、"));
      let fieldPoints=0;
      for (const [field,, refPattern, note] of fieldRules) {
        if (!refPattern.test(evidence)) continue;
        const points=field==="composition"||field==="space" ? 5 : 3.5;
        add(points, (labels[field] ? labels[field]+"可参照" : "可参照")+note);
        fieldPoints+=points;
      }
      score-=Math.max(0,fieldPoints-9);
      // A still cannot demonstrate motion. 'static' is the suggested exercise for
      // archived images, so it must not count as evidence of the film's camera.
      if (!item.refId && item.motion && item.motion!=="static") {
        for (const [,pattern,note] of moving) {
          if (pattern.test(evidence)) {
            const exact=movement.has(item.motion);
            const specific=["reverse_dolly_zoom","dolly_zoom","roll_cw","roll_ccw","boom_down","steadicam","handheld","full_orbit","rack_near","whip_right"].includes(item.motion);
            add(exact && specific ? 23 : exact ? 13 : 6, "可对照"+note);
          }
        }
      }
      if (item.film && narrative.includes(item.film)) add(22,"镜头文字提到这部作品");
      if (!score) return null;
      if (item.refId) score += 1.8;
      const reason = [...new Set(reasons.sort((a,b)=>b.points-a.points).map(x=>x.reason))].slice(0,2).join("，");
      return {item,reason,score,order};
    }).filter(Boolean);
    // Prefer another film or technique when near-tied images show substantially
    // the same setup; choosing is deterministic across edits and reloads.
    const ranked = [],filmUses=new Map(),techUses=new Map();
    while (scored.length && ranked.length<20) {
      const value=r=>r.score - 5*(filmUses.get(r.item.film)||0) - 1.4*(techUses.get(r.item.technique)||0);
      scored.sort((a,b)=>value(b)-value(a)||a.order-b.order);
      const lead=scored.shift();ranked.push({item:lead.item,reason:lead.reason});
      filmUses.set(lead.item.film,(filmUses.get(lead.item.film)||0)+1);
      techUses.set(lead.item.technique,(techUses.get(lead.item.technique)||0)+1);
    }
    return ranked;
  }
  globalThis.BoardSuggest={rank};
})();
