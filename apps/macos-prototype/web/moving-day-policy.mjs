export function movingDayDecision(welcome,status,settled){
 if(welcome?.status!=='new')return 'desk';
 if(!settled)return 'animate';
 if(['restoring','signing_in'].includes(status))return 'wait';
 return 'continue';
}
