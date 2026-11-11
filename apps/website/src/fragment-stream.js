/** Decorative reply text streams in small phrases; semantic copy stays complete. */
export function createFragmentStream(element,text){
  const words=text.match(/\S+\s*/gu)||[];const chunks=[];
  for(let i=0;i<words.length;){const length=[2,1,3][chunks.length%3];chunks.push(words.slice(i,i+length).join(''));i+=length;}
  let index=0,timer=0,active=false,disposed=false;
  function next(){timer=0;if(!active||disposed||document.hidden)return;if(index>=chunks.length){element.classList.remove('is-streaming');return;}
    const span=document.createElement('span');span.className='stream-fragment';span.textContent=chunks[index++];element.append(span);element.classList.add('is-streaming');
    timer=setTimeout(next,/[.!?。]$/.test(span.textContent.trim())?180:55);
  }
  function pause(){active=false;clearTimeout(timer);timer=0;element.classList.remove('is-streaming');}
  function complete(){if(index===chunks.length&&!active)return;pause();index=chunks.length;element.textContent=text;}
  function reset(){if(index===0&&!active&&element.textContent==='')return;pause();index=0;element.textContent='';}
  reset();
  return {start(){if(disposed||index>=chunks.length||active)return;active=true;next();},pause,complete,reset,dispose(){disposed=true;pause();},get finished(){return index>=chunks.length;}};
}
