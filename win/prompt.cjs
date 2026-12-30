'use strict';
const {ipcRenderer}=require('electron');
ipcRenderer.once('atelier:input',(_event,message,value,en)=>{
  if(en){document.getElementById('cancel').textContent='Cancel';document.querySelector('button[type=submit]').textContent='OK';}
  const input=document.getElementById('value');
  document.getElementById('label').textContent=message;
  input.value=value;
  input.select();
  input.focus();
  const answer=result=>ipcRenderer.send('atelier:answer',result);
  document.querySelector('form').onsubmit=event=>{event.preventDefault();answer(input.value);};
  document.getElementById('cancel').onclick=()=>answer(null);
  document.addEventListener('keydown',event=>{if(event.key==='Escape')answer(null);});
});
