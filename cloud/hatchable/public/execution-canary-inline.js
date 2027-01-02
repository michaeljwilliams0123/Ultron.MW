'use strict';
document.getElementById('run-task').addEventListener('click',()=>{
 const input=document.getElementById('work-input').value.trim();
 const result=document.getElementById('result');
 result.textContent=input?'Applied: '+input:'No instruction provided';
});
