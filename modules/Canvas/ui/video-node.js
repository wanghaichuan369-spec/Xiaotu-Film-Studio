(() => {
  'use strict';

  const definitions = [
    {id:'edit', label:'剪辑', section:'剪辑与解析', primary:true, needsAsset:true},
    {id:'analysis', label:'视频拉片', section:'剪辑与解析', primary:true, needsAsset:true},
    {id:'join', label:'拼接选中视频', section:'剪辑与解析', needsAsset:true},
    {id:'upscale', label:'视频高清', section:'画质与速度', primary:true, needsAsset:true},
    {id:'clay', label:'视频转白模', section:'画质与速度', primary:true, needsAsset:true},
    {id:'interpolate', label:'插帧慢放', section:'画质与速度', needsAsset:true},
    {id:'frame', label:'提取当前帧', section:'画面与声音', primary:true, needsAsset:true},
    {id:'first', label:'提取首帧', section:'画面与声音', needsAsset:true},
    {id:'last', label:'提取尾帧', section:'画面与声音', needsAsset:true},
    {id:'audio', label:'提取音频', section:'画面与声音', needsAsset:true},
    {id:'reference', label:'参考生视频', section:'生成', needsAsset:true},
    {id:'extend', label:'续写视频', section:'生成', needsAsset:true},
    {id:'camera', label:'改变运镜', section:'生成', needsAsset:true},
  ];
  const drafts = {
    reference:['参考生视频','mixed2video','参考上游视频的主体、动作和视觉风格，生成新镜头。'],
    extend:['续写视频','videoExtend2video','从上游视频末尾继续，保持人物、动作方向与场景光线连贯。'],
    camera:['改变运镜','videoEdit2video','保留上游视频中的主体和场景，把镜头运动改为缓慢向主体推进。']
  };
  const timeLabel = t => [Math.floor(t / 60), (t % 60).toFixed(3).padStart(6,'0')].join('′') + '″';

  async function exactFrame(ctx, player, seconds) {
    if (player?.readyState >= 2 && player.videoWidth && player.videoHeight) {
      const canvas = document.createElement('canvas');
      canvas.width = player.videoWidth;
      canvas.height = player.videoHeight;
      try {
        canvas.getContext('2d').drawImage(player, 0, 0);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (blob) {
          const filename = (ctx.asset.name || '视频').replace(/\.[^.]+$/, '') +
            '-当前帧-' + timeLabel(seconds) + '.png';
          return await ctx.api('/api/assets?name=' + encodeURIComponent(filename), 'POST', blob, true);
        }
      } finally {
        canvas.width = canvas.height = 0;
      }
    }
    const media = await ctx.api('/api/timeline/probe', 'POST', {assetId:ctx.asset.id});
    // When the native player has reached EOF the final displayed picture may
    // precede the timestamp by an arbitrary interval in a variable-rate file.
    const action = seconds >= media.duration - .001 ? 'last' : 'frame';
    return ctx.api('/api/process', 'POST', {action, assetIds:[ctx.asset.id], time:seconds});
  }

  async function run(id, ctx) {
    const item = definitions.find(v => v.id === id);
    if (!item) throw Error('找不到该视频操作。');
    if (item.needsAsset && !ctx.asset?.id) throw Error('请先为本节点选择视频素材。');

    const player = ctx.player?.() || document.getElementById('node-' + ctx.node.id)?.querySelector('video');
    const time = Number(ctx.playhead?.() ?? player?.currentTime ?? 0);
    const seconds = Number.isFinite(time) && time > 0 ? time : 0;
    player?.pause();
    const source = {sourceNodeId:ctx.node.id, assetId:ctx.asset.id};
    if (['upscale','interpolate','clay'].includes(id)) return ctx.openStudioTool('av', {...source, mode:id});
    if (id === 'analysis') return ctx.openStudioTool('analysis', source);
    if (id === 'edit' || id === 'join') {
      const nodeIds = [ctx.node.id];
      if (id === 'join') {
        for (const n of ctx.selectedNodes || []) {
          if (n.type === 'video' && (ctx.assetOf?.(n)?.id || n.assetId || n.asset?.id) && !nodeIds.includes(n.id)) nodeIds.push(n.id);
        }
      }
      return ctx.openStudioTool('timeline', {...source, nodeIds, mode:id, playhead:seconds});
    }
    if (drafts[id]) {
      const [title, modeType, prompt] = drafts[id];
      return ctx.newLinked('video', {title:title + ' · ' + ctx.node.title, prompt, params:{modeType}});
    }
    const asset = id === 'frame' ? await exactFrame(ctx, player, seconds) :
      await ctx.api('/api/process', 'POST', {action:id, assetIds:[ctx.asset.id]});
    const kind = id === 'audio' ? 'audio' : 'image';
    const label = id === 'frame' ? '当前帧 ' + timeLabel(seconds) : {first:'首帧', last:'尾帧', audio:'音频'}[id];
    const result = await ctx.addNode(kind, {assetId:asset.id, asset, title:ctx.node.title + ' · ' + label}, [ctx.node.id]);
    await ctx.flush();
    ctx.toast('已生成' + label + '节点。');
    return result;
  }

  window.VideoNodeActions = {items:() => definitions.map(item => ({...item})), run};
})();
