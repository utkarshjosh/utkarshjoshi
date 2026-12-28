// lowest height with snow on the ground, by month: ERA5-Land snow depth against each 0.1 degree cell's mean height
import fs from 'node:fs';
const w=fs.readFileSync(new URL('../static/home/terrain-worker.js', import.meta.url),'utf8');
const {decode,merc,TILE}=new Function(w+'\nreturn {decode,merc,TILE}')();
const get=async(u,k)=>{for(let n=0;;n++)try{const r=await fetch(u,{signal:AbortSignal.timeout(25000)});if(r.status==429){if(n>8)throw Error('429');await new Promise(r=>setTimeout(r,8000));continue}if(!r.ok)throw Error(r.status+await r.text());return await r[k]()}catch(e){if(n>8)throw e;await new Promise(r=>setTimeout(r,500))}};
const tiles={};const tile=(x,y)=>tiles[x+','+y]??=get(TILE(9)(x,y),'arrayBuffer').then(decode);
const cells=[];for(let la=29.7;la<30.41;la+=.1)for(let lo=79.7;lo<80.45;lo+=.1)cells.push([+la.toFixed(1),+lo.toFixed(1)]);
const hs=await Promise.all(cells.map(async([la,lo])=>{let s=0,n=0;for(let i=-4;i<=4;i++)for(let j=-4;j<=4;j++){const[x,y]=merc(la+i*.0111,lo+j*.0111,9),p=await tile(x>>8,y>>8),k=(y&255)*769+1+(x&255)*3;s+=p[k]*256+p[k+1]-32768;n++}return s/n}));
const use=cells.map((c,i)=>[c,hs[i]]).filter(c=>c[1]>1800&&c[1]<5300);console.log('cells',use.length,'heights',use.map(c=>Math.round(c[1])).sort((a,b)=>a-b).join(' '));
const bands={};
await Promise.all([[2016,2017],[2018,2019],[2020,2021],[2022,2023],[2024,2025]].map(async([a,b])=>{const d=await get(`https://archive-api.open-meteo.com/v1/archive?latitude=${use.map(c=>c[0][0])}&longitude=${use.map(c=>c[0][1])}&start_date=${a}-01-01&end_date=${b}-12-31&daily=snow_depth_mean&timezone=Asia%2FKolkata&models=era5_land&cell_selection=nearest`,'json');
 d.forEach((p,i)=>{const v=p.daily.snow_depth_mean;if(Math.min(...v)>5)return;const B=Math.floor(use[i][1]/400)*400;p.daily.time.forEach((t,j)=>{if(v[j]==null)return;const m=+t.slice(5,7)-1,q=(bands[B]??=Array.from({length:12},()=>[0,0,0]))[m];q[0]+=v[j]>.05;q[1]++;q[2]+=v[j]})})}));
console.log('share of days with >5 cm snow, Jan..Dec');for(const B of Object.keys(bands).sort((a,b)=>a-b))console.log(B+'-'+(+B+400),bands[B].map(q=>(q[0]/q[1]).toFixed(2)).join(' '));
