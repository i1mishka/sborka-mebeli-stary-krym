import { randomUUID } from 'node:crypto';

const MAX_FILE = 10 * 1024 * 1024;
const MAX_TOTAL = 40 * 1024 * 1024;
const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']);

export async function handler(req, res) {
  const json = (status, data) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) return json(503, { error: 'Сервис приёма заявок ещё не настроен.' });
  try {
    const form = await readMultipart(req);
    const value = (key) => String(form.fields[key] || '').trim().slice(0, 2000);
    const name = value('name'), phone = value('phone');
    if (!name || !phone) return json(400, { error: 'Укажите имя и телефон.' });
    const text = `Новая заявка — сборка мебели\nИмя: ${name}\nТелефон: ${phone}\nУслуга: ${value('service') || 'не указана'}\nКоличество: ${value('qty') || 'не указано'}\nКомментарий: ${value('comment') || 'нет'}`;
    const api = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}`;
    let response;
    if (form.files.length === 0) {
      response = await fetch(`${api}/sendMessage`, { method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text }) });
    } else if (form.files.length === 1) {
      const file = form.files[0]; const photo = file.type.startsWith('image/');
      const data = new FormData(); data.set('chat_id', process.env.TELEGRAM_CHAT_ID); data.set(photo ? 'photo' : 'document', new Blob([file.data], {type:file.type}), file.name); data.set('caption', text.slice(0, 1024));
      response = await fetch(`${api}/${photo ? 'sendPhoto' : 'sendDocument'}`, {method:'POST', body:data});
    } else {
      const data = new FormData(); data.set('chat_id', process.env.TELEGRAM_CHAT_ID); data.set('media', JSON.stringify(form.files.map((file, i) => ({type:file.type.startsWith('image/')?'photo':'document', media:`attach://${i}`, ...(i===0?{caption:text.slice(0,1024)}:{})}))));
      form.files.forEach((file,i)=>data.set(String(i),new Blob([file.data],{type:file.type}),file.name));
      response = await fetch(`${api}/sendMediaGroup`, {method:'POST',body:data});
    }
    if (!response.ok) return json(502, {error:'Не удалось передать заявку в Telegram.'});
    return json(200, {ok:true});
  } catch (error) { console.error('Request handler:', error.message); return json(400, {error:'Не удалось обработать заявку. Проверьте вложения и попробуйте снова.'}); }
}

async function readMultipart(req) {
  const chunks=[]; let size=0;
  for await (const chunk of req) { size+=chunk.length; if(size>MAX_TOTAL) throw new Error('Request too large'); chunks.push(chunk); }
  const body=Buffer.concat(chunks); const boundary=String(req.headers['content-type']||'').match(/boundary=(?:"([^"]+)"|([^;]+))/)?.slice(1).find(Boolean);
  if(!boundary) throw new Error('Invalid multipart');
  const fields={},files=[]; const marker=Buffer.from(`--${boundary}`); let pos=0;
  while((pos=body.indexOf(marker,pos))!==-1){pos+=marker.length;if(body[pos]===45)break;if(body[pos]===13)pos+=2;const endHeaders=body.indexOf('\r\n\r\n',pos);if(endHeaders<0)break;const headers=body.subarray(pos,endHeaders).toString('utf8');let start=endHeaders+4;let end=body.indexOf(Buffer.concat([Buffer.from('\r\n'),marker]),start);if(end<0)break;const data=body.subarray(start,end);pos=end+2;const name=headers.match(/name="([^"]+)"/)?.[1];const filename=headers.match(/filename="([^"]*)"/)?.[1];const type=headers.match(/content-type:\s*([^\r\n]+)/i)?.[1]?.trim().toLowerCase()||'application/octet-stream';if(!name)continue;if(filename){if(!filename)continue;if(data.length>MAX_FILE||!ALLOWED.has(type))throw new Error('Unsupported file');if(files.length>=5)throw new Error('Too many files');files.push({name:filename.replace(/[\r\n"\\]/g,'_').slice(0,120),type,data:Buffer.from(data)});}else fields[name]=data.toString('utf8');}
  return {fields,files};
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  const { createServer } = await import('node:http');
  createServer(async (req,res)=>{if(req.url==='/api/request')return handler(req,res);res.writeHead(404);res.end('Not found')}).listen(process.env.PORT||3000,()=>console.log(`API listening on ${process.env.PORT||3000}`));
}
