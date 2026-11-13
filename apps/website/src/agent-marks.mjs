const agents = [
  {id:'claude',name:'Claude',file:'claude.png'},
  {id:'chatgpt',name:'ChatGPT',file:'chatgpt.png'},
  {id:'codex',name:'Codex',file:'codex.png'},
  {id:'pi',name:'Pi',file:'pi.svg'},
  {id:'openclaw',name:'OpenClaw',file:'openclaw.svg'},
];
export const agentMark = (id, size=30) => {const agent=agents.find(item=>item.id===id);if(!agent)return '';return `<img class="agent-brand-mark" src="/assets/agents/${agent.file}" width="${size}" height="${size}" alt="${agent.name}" decoding="async">`;};
export const agentRibbon = () => `<div class="agent-ribbon">${agents.map(agent=>`<span class="agent-ribbon-item">${agentMark(agent.id,30)}<span>${agent.name}</span></span>`).join('')}</div>`;
