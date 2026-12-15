// Synthetic big home for 3D performance checks (docs/performance.md): 10 rooms, 54 walls, 21 openings, 300 items.
// mkdir -p projects/perf-big && node tools/perf-project.mjs [design.json]: writes projects/perf-big/plan.json and the design
// to feed window.ev.load(). Delete projects/perf-big afterwards (do not commit it).
import fs from 'node:fs';
const W=5,H=2,S=5,T=4; // 5x2 rooms of 5x4 m
const walls=[],open=[],rooms=[];
const face=(x1,y1,x2,y2,t)=>{const dx=x2-x1,dy=y2-y1,l=Math.hypot(dx,dy),nx=-dy/l,ny=dx/l;return [x1-nx*t/2,y1-ny*t/2,x2-nx*t/2,y2-ny*t/2,t].map(v=>Math.round(v*1000)/1000);};
const ox=-W*S/2, oy=-H*T/2;
for(let j=0;j<=H;j++)for(let i=0;i<W;i++){const t=(j==0||j==H)?0.25:0.1;const x=ox+i*S,y=oy+j*T;
 walls.push(face(x,y,x+S/2,y,t),face(x+S/2,y,x+S,y,t)); // two pieces
 if(j==0||j==H)open.push(['W',x+0.9,y,0.9,1.2,1.4,0]);}
for(let i=0;i<=W;i++)for(let j=0;j<H;j++){const t=(i==0||i==W)?0.25:0.1;const x=ox+i*S,y=oy+j*T;
 walls.push(face(x,y,x,y+T/2,t),face(x,y+T/2,x,y+T,t));
 if(i>0&&i<W)open.push(['D',x,y+1,0,0.85,2.1,90]);else if(j==0)open.push(['W',x,y+1,0.9,1.2,1.4,90]);}
open.push(['E',ox+2,oy,0,0.9,2.1,0]);
const floors=['Laminat meşe','Gri seramik','Ceviz','Carrara'];
for(let j=0;j<H;j++)for(let i=0;i<W;i++){const x=ox+i*S+.15,y=oy+j*T+.15;rooms.push(['Oda '+(j*W+i+1),floors[(i+j)%4],[x,y,x+S-.3,y,x+S-.3,y+T-.3,x,y+T-.3],i%2?{trim:true}:{}]);}
fs.writeFileSync('projects/perf-big/plan.json',JSON.stringify({name:'Perf big',wallH:2.7,faceWalls:walls,openings:open,rooms,defaultItems:[]}));
console.log(walls.length,open.length,rooms.length);
// design: 300 items
const types=['sofa','wardrobe','kcounter','fridge','toilet','vanity','shower','mirrorcab','pantry','hob','sink','vestiyer','laundry','kupper','wallpanel','socket1','switch1','hood','ovencol','thermostat'];
const items=[];let n=0;
for(let r=0;r<10;r++){const cx=ox+(r%W)*S+S/2,cy=oy+Math.floor(r/W)*T+T/2;
 for(let k=0;k<30;k++){const a=k%6,b=Math.floor(k/6);items.push({type:types[(r*7+k)%types.length],x:cx-2+a*.8,z:-(cy-1.4+b*.7),rot:(k%4)*90,uid:++n});}}
fs.writeFileSync(process.argv[2] || 'perf-design.json',JSON.stringify({items}));
