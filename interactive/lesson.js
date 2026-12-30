// Text-only instructions and a fresh editable sample. No tutorial media required.
async function openShowcase(){
  if(await switchRecord({p:M.sample()}))
    toast('已打开《最后一张票》副本，点「预览」试走两条路线。');
}

function showLesson(){
  FilmGuide.close();
  modal('文字教程',`<section class="studio-lesson">
    <h3>从一次选择到两个结局</h3>
    <p>打开《最后一张票》副本，在画布上沿连线从左往右阅读。每个节点都可以编辑。</p>
    <ol>
      <li><b>修改开场。</b>选中「检票口」，在右侧内容栏改写故事。先用文字走通剧情，随后再加自己的画面。</li>
      <li><b>改变分支。</b>选中「你会把票交给谁？」，编辑两个选项。把出口圆点拖到另一个节点，或在右侧选择目标节点。</li>
      <li><b>检查路线。</b>从头预览，走完一条路线后再试另一条。打开「走查覆盖」核对有没有遗漏的出口。</li>
      <li><b>加入素材。</b>在需要画面的节点导入自己的图片或视频。打开字幕或音轨面板调整对白和声音。探索节点可以在画面上设置点击热区。</li>
      <li><b>交付作品。</b>完成项目检查后，导出 JSON 留作修改。要让别人直接游玩，请导出 HTML 播放包。两种文件都会嵌入所用素材，分享前请核对发布权限。</li>
    </ol>
    <footer>${btn('lessonBack','left','新手中心')}${btn('showcase','fork','新建文字示例副本',undefined,'','primary')}</footer>
  </section>`,620);
}
