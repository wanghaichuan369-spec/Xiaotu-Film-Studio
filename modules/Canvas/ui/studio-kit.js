'use strict';
window.StudioKit=(()=>{
 function el(tag,text,cls){const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;}
 function action(text,fn,cls){const b=el('button',text,cls);b.type='button';b.addEventListener('click',fn);return b;}
 function field(text,input){const l=el('label',null,'field');l.append(el('span',text),input);return l;}
 function sheet(title){const d=el('dialog',null,'studio-sheet'),head=el('div',null,'dialogHead'),body=el('div',null,'studio-body'),foot=el('div',null,'studio-foot'),msg=el('p','','studio-status');msg.setAttribute('role','status');
  const close=action('完成',()=>d.close());head.append(el('h2',title),close);d.append(head,body,msg,foot);document.body.append(d);
  const done=new Promise(resolve=>d.addEventListener('close',()=>{d.remove();resolve();},{once:true}));d.showModal();return {d,body,foot,msg,done,close};
 }
 function download(blob,name){const url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
 function select(options){const n=el('select');for(const item of options){const [v,k]=Array.isArray(item)?item:[item,item];const o=el('option',k);o.value=v;n.append(o);}return n;}
 return {el,action,field,sheet,download,select};
})();
