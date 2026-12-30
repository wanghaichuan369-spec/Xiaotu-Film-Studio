'use strict';
window.StudioDirector=(()=>{
 let current=null,opening=false;
 return {
  async open(ctx){if(opening||current)return;opening=true;try{const {Editor}=await import('./director-editor.js');current=new Editor(ctx);await current.open();}finally{current?.dispose();current=null;opening=false;}},
  async flush(){if(current)await current.flush();}
 };
})();
