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
}
function receive(value) {
  if (!value || value.byteLength!==20 || value.getUint8(0)!==1) return;
  const state=value.getUint8(1);
  sample={phase:state&7,error:Boolean(state&128),warning:Boolean(state&64),steps:value.getUint32(8,true),active:value.getUint32(12,true),pace:value.getUint16(16,true)/10,angle:value.getInt16(18,true)};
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
    device.addEventListener('gattserverdisconnected',disconnected);
    const server=await device.gatt.connect();
    const service=await server.getPrimaryService(uuid(1));
    const telemetry=await service.getCharacteristic(uuid(2));
    control=await service.getCharacteristic(uuid(3));
    telemetry.addEventListener('characteristicvaluechanged',e=>receive(e.target.value));
    await telemetry.startNotifications();
    receive(await telemetry.readValue());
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
function records(){return JSON.parse(localStorage.getItem(storageKey)||'[]');}
function history(){
  const list=byId('history');list.replaceChildren();
  try{for(const item of records()){const li=document.createElement('li');li.textContent=new Date(item.date).toLocaleString('ja-JP')+'　'+item.steps+'歩　'+clock(item.active);list.append(li);}
    if(!list.children.length)list.textContent='保存した記録はありません。';
  }catch{list.textContent='このブラウザの記録を読み込めません。';}
}
byId('save').onclick=()=>{
  if(!sample || sample.phase!==4)return;
  try{const items=records();items.unshift({date:Date.now(),steps:sample.steps,active:sample.active});localStorage.setItem(storageKey,JSON.stringify(items));history();byId('message').textContent='このスマホに保存しました。';}
  catch{byId('message').textContent='記録の保存に失敗しました。ブラウザの保存設定を確認してください。';}
};
history();paint();
