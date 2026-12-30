'use strict';
const canvas = document.querySelector('canvas');
let scene, plate;
window.prepare = async (shot, width, height, picture) => {
  if (!window.BoardRender?.draw) throw Error('分镜绘制工具尚未载入。');
  scene=shot;
  canvas.width=width;
  canvas.height=height;
  if (picture) {
    plate=new Image();
    plate.src=picture;
    await plate.decode();
  }
};
window.renderFrame = time => {
  BoardRender.draw(canvas,scene,time,plate);
  return canvas.toDataURL('image/jpeg',.94).split(',')[1];
};
