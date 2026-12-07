'use strict';
const byId = id => document.getElementById(id);
const uuid = n => 'ea65000' + n + '-d986-4dee-a3c2-9077dc08013f';
const phases = ['本体を付けたペダルを下端に置いてください。', '下端を記録中。そのまま約1秒静止してください。', '同じペダルを上端に置いてください。', '上端を記録中。そのまま約1秒静止してください。', '校正済み'];
const clock = ms => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2,'0');
const storageKey = 'xiser-sessions-v1';
let device, control, sample, pending = false;
function paint() {
  const ready = Boolean(control && sample);
  byId('steps').textContent = ready ? sample.steps.toLocaleString() : '—';
  byId('duration').textContent = ready ? clock(sample.active) : '—';
  byId('pace').textContent = ready ? sample.pace.toFixed(1) : '—';
  byId('angle').textContent = ready && sample.angle !== -32768 ? (sample.angle/100).toFixed(1)+'°' : '—';
  byId('phase').textContent = ready ? (sample.error ? 'IMUの更新が止まっています。' : (sample.warning ? (sample.phase===4 ? '校正の保存に失敗。' : '上下の角度差を確認。') : '') + phases[sample.phase]) : '接続すると校正状態が表示されます。';
  byId('capture').hidden = !(ready && [0,2].includes(sample.phase));
  byId('capture').disabled = pending || !ready || sample.error;
  byId('capture').textContent = ready && sample.phase===2 ? '上端を記録' : '下端を記録';
  for(const id of ['save','reset','cal']) byId(id).disabled = !ready || pending || sample.phase!==4;
  const current=ready && sample.phase===4 ? sample : null;
  const saved=current && savedRecord();
  const unchanged=current && saved && current.steps===saved.steps && current.active===saved.active;
  byId('save').disabled=byId('save').disabled || !current?.steps || Boolean(unchanged);
  byId('save').textContent=unchanged ? '保存済み' : saved ? '記録を更新' : '結果を保存';
  const snapshot=saved || (current && matchingLegacy(items,current));
  showPeriod(current ? Math.max(0,current.steps-(snapshot?.steps || 0)) : 0);
}
function receive(value) {
  if (!value || value.byteLength!==20 || value.getUint8(0)!==1) return;
  const state=value.getUint8(1);
  const previous=sample;
  sample={phase:state&7,error:Boolean(state&128),warning:Boolean(state&64),steps:value.getUint32(8,true),active:value.getUint32(12,true),pace:value.getUint16(16,true)/10,angle:value.getInt16(18,true)};
  const saved=savedRecord();
  const restarted=previous && (sample.steps<previous.steps || sample.active<previous.active || (previous.phase===4 && sample.phase!==4));
  if (restarted || (saved && (sample.phase!==4 || sample.steps<saved.steps || sample.active<saved.active))) {
    const previousGeneration=generation;
    generation=crypto.randomUUID();
    try {
      const stored=localStorage.getItem(generationKey());
      if(stored && stored!==previousGeneration) generation=stored;
      else localStorage.setItem(generationKey(),generation);
    } catch {}
  }
  paint();
}
function showBattery(value) {
  const valid = value && value.byteLength === 2;
  const level = valid ? value.getUint8(0) : 255;
  const usb = valid && (value.getUint8(1) & 1);
  byId('battery').textContent = '本体電池 ' + (level <= 100 ? level + '%' : '—') + (usb ? ' · USB' : '');
}
function disconnected() {
  showBattery(null);
  control=null;sample=null;pending=false;
  byId('connect').textContent='本体に接続';byId('connect').disabled=false;
  byId('state').textContent='未接続';paint();
}
byId('connect').onclick=async()=>{
  if(device?.gatt.connected && control){device.gatt.disconnect();return;}
  if(!navigator.bluetooth){byId('state').textContent='AndroidのChromeでこのページを開いてください。';return;}
  byId('connect').disabled=true;byId('state').textContent='本体を選んでください…';
  try{
    device=await navigator.bluetooth.requestDevice({filters:[{services:[uuid(1)]}]});
    try { generation=localStorage.getItem(generationKey()) || 'first'; } catch { generation='first'; }
    device.addEventListener('gattserverdisconnected',disconnected);
    const server=await device.gatt.connect();
    const service=await server.getPrimaryService(uuid(1));
    const telemetry=await service.getCharacteristic(uuid(2));
    control=await service.getCharacteristic(uuid(3));
    telemetry.addEventListener('characteristicvaluechanged',e=>receive(e.target.value));
    await telemetry.startNotifications();
    const beforeRead=sample;
    const initial=await telemetry.readValue();
    if(sample===beforeRead) receive(initial);
    try {
      const power = await service.getCharacteristic(uuid(4));
      power.addEventListener('characteristicvaluechanged',e=>showBattery(e.target.value));
      await power.startNotifications();
      showBattery(await power.readValue());
    } catch {
      // Older StickS3 firmware exposes only the workout characteristics.
      showBattery(null);
    }
    if (!device.gatt.connected) throw Error('本体の電源を確認してください。');
    byId('state').textContent='Xiser StickS3 に接続中';byId('connect').textContent='切断';byId('message').textContent='';
  } catch(e){if(device?.gatt.connected)device.gatt.disconnect();disconnected();byId('message').textContent=e.name==='NotFoundError'?'本体の電源とBluetoothを確認して、もう一度接続してください。':'接続できませんでした。'+e.message;}
  finally{byId('connect').disabled=false;}
};
async function command(code) {
  if(!control || pending) return;
  pending=true;paint();
  try{await control.writeValueWithResponse(Uint8Array.of(code));}
  catch(e){byId('message').textContent='操作を送信できませんでした。再接続してください。';}
  finally{pending=false;paint();}
}
byId('capture').onclick=()=>command(sample?.phase===2?3:2);
byId('cal').onclick=()=>{if(confirm('校正をやり直しますか？ 校正完了時に今回の計測値がゼロになります。'))command(1);};
byId('reset').onclick=()=>{if(confirm('今回の歩数と時間をゼロにしますか？ 記録を残す場合は先に「結果を保存」を押してください。'))command(4);};
// Original schematic maps. Distances between landmarks follow diagram length.
const courses = {
  biwa: {
    km:200, loop:true, water:'琵琶湖', caption:[161,108],
    points:[[112,180],[119,168],[121,151],[135,138],[151,133],[164,118],[181,121],[196,109],[211,87],[216,62],[209,43],[215,25],[201,33],[192,23],[187,37],[172,30],[154,49],[147,67],[132,72],[128,92],[136,115],[124,132],[115,150],[106,171],[112,180]],
    stops:[[0,'大津',-32,9],[5,'近江八幡',7,16],[8,'彦根',10,3],[10,'長浜',10,1],[15,'マキノ',-48,-7],[18,'高島',-35,0]]
  },
  tokyo: {
    km:5, loop:true, water:'皇居', caption:[158,114],
    points:[[179,165],[197,157],[213,137],[223,111],[219,88],[215,66],[197,55],[169,46],[150,39],[122,53],[109,72],[107,99],[108,119],[134,142],[159,159],[179,165]],
    stops:[[0,'桜田門',5,15],[3,'大手門',8,4],[6,'竹橋',4,-9],[9,'千鳥ヶ淵',-58,-2],[12,'半蔵門',-44,7]]
  },
  seto: {
    km:70, loop:false, water:'瀬戸内海', caption:[197,156],
    points:[[264,30],[248,43],[244,57],[224,61],[215,77],[196,75],[179,88],[166,82],[155,98],[134,98],[124,109],[127,121],[113,126],[97,122],[91,140],[76,149],[64,173]],
    stops:[[0,'尾道',7,3],[2,'向島',4,15],[4,'因島',8,9],[6,'生口島',-30,-12],[9,'大三島',-40,-5],[11,'伯方島',9,9],[14,'大島',5,11],[16,'今治',-29,14]]
  }
};
const courseSelect=byId('course');
let savedCourse;
try { savedCourse=localStorage.getItem('xiser-course'); } catch {}
courseSelect.value=Object.hasOwn(courses,savedCourse) ? savedCourse : 'biwa';
const period=byId('period');
period.value='week';
let offset=0;
period.onchange=()=>{offset=0;paint();};
byId('earlier').onclick=()=>{offset--;paint();};
byId('later').onclick=()=>{if(offset<0) offset++;paint();};
function dayKey(date){
  return date.getFullYear()*10000+(date.getMonth()+1)*100+date.getDate();
}
function showPeriod(liveSteps){
  const mode=period.value, all=mode==='all';
  const start=new Date(Date.now());
  start.setHours(0,0,0,0);
  if(mode==='month') start.setMonth(start.getMonth()+offset,1);
  if(mode==='week') start.setDate(start.getDate()-(start.getDay()+6)%7+7*offset);
  if(mode==='day') start.setDate(start.getDate()+offset);
  const end=new Date(start);
  if(mode==='week') end.setDate(start.getDate()+6);
  if(mode==='month') end.setMonth(start.getMonth()+1,0);
  const first=dayKey(start), last=dayKey(end);
  const fmt=d=>[d.getFullYear(),d.getMonth()+1,d.getDate()].join('/');
  byId('range').textContent=all ? '全期間' : fmt(start)+(mode==='day' ? '' : ' – '+(end.getFullYear()===start.getFullYear() ? (end.getMonth()+1)+'/'+end.getDate() : fmt(end)));
  const unit={day:'日',week:'週',month:'月'}[mode];
  const names={day:['今日','昨日'],week:['今週','先週'],month:['今月','先月']};
  byId('periodName').textContent=all ? '全期間の合計' : (names[mode][-offset] || (-offset)+unit+'前')+'の合計';
  if(!all){
    byId('earlier').textContent='← 前の'+unit;
    byId('later').textContent='次の'+unit+' →';
  }
  byId('earlier').hidden=byId('later').hidden=all;
  byId('later').disabled=offset===0;
  let steps=all || offset===0 ? liveSteps : 0;
  for(const [day,count] of dailySteps) if(all || (day>=first && day<=last)) steps+=count;
  byId('periodSteps').textContent=steps.toLocaleString('ja-JP')+' 歩';
  byId('emptyPeriod').hidden=steps!==0;
  plot(steps);
}
let plottedCourse, plottedSteps;
function plot(steps) {
  const course=courses[courseSelect.value];
  if (plottedCourse===course && plottedSteps===steps) return;
  const {points,stops}=course;
  const lengths=[0];
  for(let i=1;i<points.length;i++) lengths.push(lengths[i-1]+Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]));
  const total=lengths.at(-1), metres=steps*0.7, courseM=course.km*1000;
  const fraction=course.loop ? (metres%courseM)/courseM : Math.min(1,metres/courseM);
  const at=fraction*total;
  const next=lengths.findIndex(n=>n>at);
  const i=next<0 ? points.length-1 : next;
  const t=(at-lengths[i-1])/(lengths[i]-lengths[i-1]);
  const [x,y]=points[i-1].map((v,j)=>v+(points[i][j]-v)*t);
  if(plottedCourse!==course) {
    const outline=points.map(p=>p.join(',')).join(' ');
    const water=course===courses.seto;
    const land=water ? points.filter((_,j)=>j%2===0).map(([a,b])=>'<ellipse cx="'+a+'" cy="'+b+'" rx="14" ry="8" fill="#e1ebd4" transform="rotate(-24 '+a+' '+b+')"/>').join('') : '';
    byId('map').innerHTML='<rect width="340" height="208" fill="'+(water?'#cbe5e6':'#edf2e6')+'"/>'+land+
      '<polyline id="trail" points="'+outline+'" fill="'+(water?'none':course===courses.tokyo?'#ccdfbc':'#b6dce0')+'" stroke="#75938c" stroke-width="3" stroke-linejoin="round"/>'+
      '<polyline id="walked" points="'+outline+'" fill="none" stroke="#17705b" stroke-width="4" stroke-linejoin="round"/>'+
      '<text class="water" x="'+course.caption[0]+'" y="'+course.caption[1]+'" text-anchor="middle">'+course.water+'</text>'+
      stops.map(([j,name,dx,dy])=>'<circle cx="'+points[j][0]+'" cy="'+points[j][1]+'" r="2.5" fill="#385a50"/><text x="'+(points[j][0]+dx)+'" y="'+(points[j][1]+dy)+'">'+name+'</text>').join('')+
      '<circle id="walker" r="5.5" stroke="white" stroke-width="2" fill="#b84f21"/>';
  }
  byId('walked').setAttribute('stroke-dasharray',at+' '+(total+1));
  byId('walker').setAttribute('cx',x); byId('walker').setAttribute('cy',y);
  const distance=m=>m<1000 ? Math.round(m)+' m' : (m/1000).toLocaleString('ja-JP',{maximumFractionDigits:2})+' km';
  byId('distance').textContent=distance(metres);
  byId('laps').textContent=course.loop ? (Math.floor(metres/courseM)+1)+'周目 ／ 1周 '+course.km+' km' : '全長 '+course.km+' km';
  const stop=stops.find(([j])=>lengths[j]>at) || (course.loop ? [points.length-1,stops[0][1]] : null);
  byId('leg').textContent=stop ? '次の地点　'+stop[1]+'まで約 '+distance((lengths[stop[0]]-at)/total*courseM) : '今治に到着！';
  plottedCourse=course;plottedSteps=steps;
}
courseSelect.onchange=()=>{
  try {localStorage.setItem('xiser-course',courseSelect.value);} catch {}
  paint();
};

let generation='first', items=[];
const dailySteps=new Map();
function generationKey(){return 'xiser-generation-'+(device?.id || 'stick');}
function sessionId(){return generationKey()+'/'+generation;}
function records(){return JSON.parse(localStorage.getItem(storageKey)||'[]');}
function matchingLegacy(rows,current){
  const latest=rows[0];
  return generation==='first' && latest && !latest.id && latest.steps===current.steps && latest.active===current.active ? latest : null;
}
function savedRecord(){return items.find(row=>row.id===sessionId());}
function history(){
  const list=byId('history');list.replaceChildren();
  try{
    items=records();
    dailySteps.clear();
    for(const row of items){
      for(const [day,count] of Object.entries(row.days || {[dayKey(new Date(row.date))]:row.steps})){
        dailySteps.set(+day,(dailySteps.get(+day) || 0)+count);
      }
    }
    for(const [index,item] of items.entries()){
      const li=document.createElement('li');
      li.textContent=new Date(item.date).toLocaleString('ja-JP')+'　'+item.steps.toLocaleString()+'歩　'+clock(item.active);
      const remove=document.createElement('button');remove.textContent='削除';
      remove.onclick=()=>{
        if(confirm('この記録を削除しますか？')) changeRecords(rows=>{
          const match=rows[index];
          if (match && match.date===item.date && match.steps===item.steps && match.active===item.active && match.id===item.id) rows.splice(index,1);
        });
      };
      li.append(remove);list.append(li);
    }
    if(!items.length)list.textContent='保存した記録はありません。';
  }catch{list.textContent='このブラウザの記録を読み込めません。';}
}
async function changeRecords(change,message){
  const update=()=>{
    const rows=records();
    change(rows);
    localStorage.setItem(storageKey,JSON.stringify(rows));
    history();paint();
    if(message)byId('message').textContent=message;
  };
  try{if(navigator.locks) await navigator.locks.request(storageKey,update); else update();}
  catch{byId('message').textContent='記録の保存に失敗しました。ブラウザの保存設定を確認してください。';}
}
byId('save').onclick=()=>{
  if(byId('save').disabled || !sample || sample.phase!==4)return;
  const {steps,active}=sample, id=sessionId();
  const now=Date.now(), day=dayKey(new Date(now));
  return changeRecords(rows=>{
    let row=rows.find(item=>item.id===id);
    // Adopt an identical latest snapshot saved by the original single-device app.
    if(!row) row=matchingLegacy(rows,{steps,active});
    if(row){
      row.days ||= {[dayKey(new Date(row.date))]:row.steps};
      row.days[day]=(row.days[day] || 0)+Math.max(0,steps-row.steps);
      row.id=id;row.steps=Math.max(row.steps,steps);row.active=Math.max(row.active,active);
    } else rows.unshift({id,date:now,steps,active,days:{[day]:steps}});
  },'このスマホに保存しました。');
};
globalThis.addEventListener?.('storage',e=>{
  if(e.key===storageKey || e.key===null){history();paint();}
});
history();paint();

// Refresh calendar boundaries while the dashboard is open without a BLE connection.
globalThis.setInterval?.(()=>{if(!document.hidden) paint();},60000);
document.addEventListener?.('visibilitychange',()=>{if(!document.hidden) paint();});
