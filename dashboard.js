                                          
                                                                                                                                     
                                                                                                                     
                                                                              
                                                                   
const fflate = (window                                                                                                                                     ).fflate;
const today = ()         => {
  const d = new Date();
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
};
const uid = ()         => globalThis.crypto?.randomUUID?.() || Date.now().toString(36)+Math.random().toString(36).slice(2);
let state            = {members:[],payments:[],revision:0};
const requestedPage = location.pathname.replace(/\/+$/,'').split('/').pop() || 'overview';
let page = ['overview','members','payments','documents'].includes(requestedPage) ? requestedPage : 'overview';
let editing                = null;
let busy = false;
let workspaceReady = false;
let authSession                     = null;
function el                       (id        )    { return document.getElementById(id)     ; }
const editor = el                   ('editor');
const memberForm = el                 ('memberForm');
const paymentForm = el                 ('paymentForm');
const inviteForm = el                 ('inviteForm');
const inviteDialog = el                   ('inviteDialog');
const inviteStatus = el                      ('inviteStatus');
const reportNotice = el                      ('reportNotice');
const search = el                  ('search');
const filter = el                   ('filter');
function formField(form                 , name        )                   { return form.elements.namedItem(name)                    ; }
function clearSession()       {
  authSession = null;
  sessionStorage.removeItem('bathlabine-session');
  location.replace('./login-preview.html');
}
async function signOut()                {
  const token = authSession?.access_token;
  try {
    if (token) {
      const configResponse = await fetch('./api/config');
      const config = await configResponse.json();
      if (config.configured) {
        const response = await fetch(`${config.supabaseUrl}/auth/v1/logout`, {
          method:'POST',
          headers:{apikey:config.supabaseAnonKey,Authorization:'Bearer '+token}
        });
        if (!response.ok) console.error('Supabase sign-out failed:',response.status);
      }
    }
  } catch (error) {
    console.error('Could not revoke the Supabase session:',error);
  } finally {
    clearSession();
  }
}
async function refreshSession()                   {
  if (!authSession?.refresh_token) return false;
  const configResponse = await fetch('./api/config');
  const config = await configResponse.json();
  if (!config.configured) return false;
  const response = await fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: {apikey:config.supabaseAnonKey,'Content-Type':'application/json'},
    body: JSON.stringify({refresh_token:authSession.refresh_token})
  });
  if (!response.ok) return false;
  authSession = await response.json()               ;
  sessionStorage.setItem('bathlabine-session',JSON.stringify(authSession));
  return true;
}
async function apiFetch(url        , init              = {})                    {
  if (!authSession?.access_token) {
    clearSession();
    throw new Error('Sign in is required.');
  }
  const headers = new Headers(init.headers);
  headers.set('Authorization','Bearer '+authSession.access_token);
  let response = await fetch(url,{...init,headers});
  if (response.status === 401 && await refreshSession()) {
    headers.set('Authorization','Bearer '+authSession .access_token);
    response = await fetch(url,{...init,headers});
  }
  if (response.status === 401) clearSession();
  return response;
}
async function loadAdminControls()                {
  const notice = el                      ('adminNotice');
  try {
    const response = await apiFetch('./api/admin/status');
    const result = await response.json().catch(() => ({}))                                    ;
    if (!response.ok) {
      notice.textContent = result.error || 'Could not load user administration settings.';
      notice.hidden = false;
      return;
    }
    el                   ('inviteUsers').hidden = result.isAdmin !== true;
  } catch (error) {
    notice.textContent = error instanceof Error ? 'User administration is unavailable: '+error.message : 'User administration is unavailable.';
    notice.hidden = false;
  }
}
async function persist()                {
  if (!workspaceReady) {
    alert('Workspace data is not available. Reload and verify your access before making changes.');
    return;
  }
  if (busy) return;
  busy = true;
  try {
    const response = await apiFetch('./api/workspace',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(state)});
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}))                                                ;
      if (response.status === 409 || problem.code === '40001') {
        workspaceReady = false;
        el                   ('add').disabled = true;
      }
      throw new Error(problem.message || problem.error || 'Database rejected the save ('+response.status+').');
    }
    const saved = await response.json()                     ;
    state.revision = saved.revision;
  } catch (error) { alert(error instanceof Error ? 'Changes could not be saved: '+error.message : 'Changes could not be saved.'); }
  finally { busy = false; render(); }
}
function textElement(tag        , text        , className = '')              {
  const node = document.createElement(tag); node.textContent = text; node.className = className; return node;
}
function cell(row                     , value = '')                       { const td = row.insertCell(); td.textContent = value; return td; }
function action(label        , callback            , extra = '')                    {
  const b = document.createElement('button'); b.className = 'action '+extra; b.textContent = label; b.onclick = callback; return b;
}
function memberName(key        )         { return state.members.find(m=>m.key===key)?.name || 'Former member'; }
function render()       {
  const paid = state.members.filter(m=>m.paid).length;
  el('total').textContent = String(state.members.length); el('paid').textContent = String(paid);
  el('unpaid').textContent = String(state.members.length-paid);
  const percent = state.members.length ? Math.round(paid/state.members.length*100) : 0;
  el('percent').textContent = percent+'%'; el('bar').style.width = percent+'%';
  el('progressText').textContent = paid+' of '+state.members.length+' members paid.';
  const wards = el('wards'); wards.replaceChildren();
  const counts = new Map               ();
  for (const m of state.members) counts.set(m.ward,(counts.get(m.ward)||0)+1);
  for (const [ward,count] of [...counts].sort((a,b)=>b[1]-a[1]).slice(0,5)) {
    const row = textElement('div','','ward-row'); const track = textElement('div','','track'); const bar = textElement('div','');
    bar.style.width = (count/Math.max(1,...counts.values())*100)+'%'; track.append(bar);
    row.append(textElement('span',ward),track,textElement('strong',String(count))); wards.append(row);
  }
  if (!counts.size) wards.append(textElement('p','No wards yet.'));
  const headings = page === 'payments' ? ['Member','Date','Amount','Reference','Status'] : page === 'documents' ? ['Member','Document type','File','Action'] : ['Member','ID number','Phone','Ward','Payment','Actions'];
  const head = el('head'); head.replaceChildren(); const hr = document.createElement('tr');
  for (const h of headings) hr.append(textElement('th',h)); head.append(hr);
  const rows = el                         ('rows'); rows.replaceChildren();
  const q = search.value.trim().toLowerCase();
  let count = 0;
  if (page === 'payments') {
    for (const p of [...state.payments].reverse()) {
      if (![memberName(p.member),p.note,p.date].join(' ').toLowerCase().includes(q)) continue;
      const row = rows.insertRow(); cell(row,memberName(p.member)); cell(row,p.date); cell(row,p.amount === null ? 'Not specified' : p.amount.toFixed(2));
      cell(row,p.note || '—'); cell(row,p.reversed ? 'Reversed' : 'Recorded'); count++;
    }
  } else if (page === 'documents') {
    for (const m of state.members) for (const [kind,doc] of Object.entries(m.docs)) {
      if (![m.name,kind,doc.name].join(' ').toLowerCase().includes(q)) continue;
      const row = rows.insertRow(); cell(row,m.name); cell(row,docLabel(kind)); cell(row,doc.name);
      cell(row).append(action('Download',()=>download(doc))); count++;
    }
  } else {
    for (const m of state.members) {
      if (![m.name,m.idNumber,m.phone,m.ward].some(v=>v.toLowerCase().includes(q))) continue;
      if (filter.value !== 'all' && (filter.value === 'paid') !== m.paid) continue;
      const row = rows.insertRow(); const name = cell(row); name.className = 'member';
      name.append(textElement('span',m.name.split(/\s+/).slice(0,2).map(w=>w[0]||'').join('').toUpperCase(),'initial'),document.createTextNode(m.name));
      cell(row,m.idNumber); cell(row,m.phone); cell(row,m.ward);
      const status = textElement('span',m.paid ? '✓ Paid' : '◷ Unpaid','status'+(m.paid?'':' unpaid')); cell(row).append(status);
      const actions = cell(row); const tick = document.createElement('input'); tick.type = 'checkbox'; tick.checked = m.paid;
      tick.setAttribute('aria-label','Payment received for '+m.name); tick.onchange = () => { m.paid = tick.checked;
        if (m.paid) state.payments.push({key:uid(),member:m.key,amount:null,date:today(),note:'Status marked paid',reversed:false});
        else for (const p of state.payments.filter(p=>p.member===m.key)) p.reversed = true;
        void persist();
      };
      actions.append(tick,' ',action('View',()=>detail(m)),action('Edit',()=>edit(m)),action('Delete',()=>{
        if (confirm('Delete this member and their documents? Payment history will retain the member as a former member.')) {
          state.members = state.members.filter(x=>x.key!==m.key); void persist();
        }
      },'delete')); count++;
    }
  }
  if (!count) { const row = rows.insertRow(); const td = cell(row,'No records found.'); td.colSpan = headings.length; td.className = 'empty'; }
  el('count').textContent = count+' records'; el('foot').textContent = 'Showing '+count+' records';
}
function docLabel(kind        )         { return kind === 'idDoc' ? 'ID document' : kind === 'affidavit' ? 'Affidavit' : 'Letter'; }
function download(doc     )       {
  const a = document.createElement('a'); a.href = doc.data; a.download = doc.name; a.click();
}
function xmlEscape(value        )         {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'')
    .replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char] || char));
}
function excelColumn(index        )         {
  let value = index+1;
  let name = '';
  while (value) {
    value--;
    name = String.fromCharCode(65+value%26)+name;
    value = Math.floor(value/26);
  }
  return name;
}
function worksheetXml(rows                     )         {
  const lastColumn = excelColumn(rows[0].length-1);
  const sheetRows = rows.map((row,rowIndex)=>{
    const cells = row.map((value,columnIndex)=>{
      const ref = excelColumn(columnIndex)+(rowIndex+1);
      if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"><v>${value}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(String(value))}</t></is></c>`;
    }).join('');
    return `<row r="${rowIndex+1}">${cells}</row>`;
  }).join('');
  const filter = rows.length>1 ? `<autoFilter ref="A1:${lastColumn}${rows.length}"/>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><dimension ref="A1:${lastColumn}${rows.length}"/><sheetData>${sheetRows}</sheetData>${filter}<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;
}
function exportReport()       {
  try {
    const members                      = [
      ['Member name','ID number','Phone','Ward','Payment status'],
      ...state.members.map(member=>[member.name,member.idNumber,member.phone,member.ward,member.paid?'Paid':'Unpaid'])
    ];
    const payments                      = [
      ['Member name','Date','Amount','Reference','Status'],
      ...[...state.payments].reverse().map(payment=>[
        memberName(payment.member),payment.date,payment.amount ?? '',payment.note,payment.reversed?'Reversed':'Recorded'
      ])
    ];
    const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>';
    const rootRelationships = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
    const workbook = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Members" sheetId="1" r:id="rId1"/><sheet name="Payments" sheetId="2" r:id="rId2"/></sheets></workbook>';
    const workbookRelationships = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>';
    const workbookBytes = fflate.zipSync({
      '[Content_Types].xml':fflate.strToU8(contentTypes),
      '_rels/.rels':fflate.strToU8(rootRelationships),
      'xl/workbook.xml':fflate.strToU8(workbook),
      'xl/_rels/workbook.xml.rels':fflate.strToU8(workbookRelationships),
      'xl/worksheets/sheet1.xml':fflate.strToU8(worksheetXml(members)),
      'xl/worksheets/sheet2.xml':fflate.strToU8(worksheetXml(payments))
    },{level:6});
    const url = URL.createObjectURL(new Blob([workbookBytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Bathlabine_CPA_Report_'+today()+'.xlsx';
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    reportNotice.hidden = true;
  } catch (error) {
    reportNotice.textContent = error instanceof Error ? 'Could not create the Excel report: '+error.message : 'Could not create the Excel report.';
    reportNotice.hidden = false;
  }
}
function detail(m        )       {
  el('detailTitle').textContent = m.name;
  const body = el('detailBody'); body.className = 'detail-list'; body.replaceChildren();
  for (const [label,value] of [['ID number',m.idNumber],['Phone',m.phone],['Ward',m.ward],['Payment',m.paid?'Paid':'Unpaid']]) {
    const p = textElement('p',''); p.append(textElement('strong',label+'  '),document.createTextNode(value)); body.append(p);
  }
  for (const kind of ['idDoc','affidavit','letter']) {
    const p = textElement('p',''); p.append(textElement('strong',docLabel(kind)+'  '));
    const doc = m.docs[kind]; if (doc) p.append(action(doc.name,()=>download(doc))); else p.append('Not attached');
    body.append(p);
  }
  el                   ('detail').showModal();
}
function edit(m         )       {
  editing = m?.key || null; memberForm.reset(); el('formTitle').textContent = m ? 'Edit member' : 'Add member';
  for (const name of ['name','idNumber','phone','ward']         ) formField(memberForm,name).value = m?.[name] || '';
  for (const kind of ['idDoc','affidavit','letter']) el(kind+'Name').textContent = m?.docs[kind] ? 'Current: '+m.docs[kind].name : 'No file attached';
  editor.showModal();
}
function readDoc(file      )               {
  return new Promise((resolve,reject) => {
    const reader = new FileReader(); reader.onload = () => resolve({name:file.name,data:String(reader.result)});
    reader.onerror = () => reject(reader.error); reader.readAsDataURL(file);
  });
}
memberForm.addEventListener('submit',async event => {
  event.preventDefault(); if (busy) return;
  const values = {name:formField(memberForm,'name').value.trim(),idNumber:formField(memberForm,'idNumber').value.trim(),phone:formField(memberForm,'phone').value.trim(),ward:formField(memberForm,'ward').value.trim()};
  if (Object.values(values).some(v=>!v)) return;
  const old = state.members.find(m=>m.key===editing);
  const docs                     = {...old?.docs};
  try {
    for (const kind of ['idDoc','affidavit','letter']) {
      const file = formField(memberForm,kind).files?.[0]; if (!file) continue;
      if (file.size > 2*1024*1024 || !/\.(pdf|jpe?g|png)$/i.test(file.name)) { alert('Choose a PDF, JPG or PNG up to 2 MB.'); return; }
      docs[kind] = await readDoc(file);
    }
  } catch { alert('Could not read the selected file.'); return; }
  if (old) Object.assign(old,values,{docs});
  else state.members.push({key:uid(),...values,paid:false,docs});
  editor.close(); await persist();
});
function payment()       {
  if (!state.members.length) { alert('Add a member first.'); return; }
  paymentForm.reset(); const select = paymentForm.elements.namedItem('member')                     ; select.replaceChildren();
  for (const m of state.members) { const option = document.createElement('option'); option.value = m.key; option.textContent = m.name; select.append(option); }
  formField(paymentForm,'date').value = today(); el                   ('paymentDialog').showModal();
}
const uploadForm = el                 ('uploadForm');
function uploadDocument()       {
  if (!state.members.length) { alert('Add a member first.'); return; }
  uploadForm.reset();
  const select = uploadForm.elements.namedItem('member')                     ;
  select.replaceChildren();
  for (const m of state.members) {
    const option = document.createElement('option'); option.value = m.key; option.textContent = m.name; select.append(option);
  }
  el                   ('uploadDialog').showModal();
}
uploadForm.addEventListener('submit',async event => {
  event.preventDefault(); if (busy) return;
  const member = state.members.find(m=>m.key===formField(uploadForm,'member').value);
  const kind = formField(uploadForm,'kind').value;
  const file = formField(uploadForm,'document').files?.[0];
  if (!member || !file) return;
  if (file.size > 2*1024*1024 || !/\.(pdf|jpe?g|png)$/i.test(file.name)) {
    alert('Choose a PDF, JPG or PNG up to 2 MB.'); return;
  }
  if (member.docs[kind] && !confirm('Replace the existing document for this member?')) return;
  try {
    const doc = await readDoc(file);
    member.docs[kind] = doc;
    el                   ('uploadDialog').close();
    await persist();
  } catch { alert('Could not read the selected file.'); }
});
paymentForm.addEventListener('submit',event => {
  event.preventDefault(); if (busy) return;
  const member = formField(paymentForm,'member').value; const m = state.members.find(x=>x.key===member); if (!m) return;
  state.payments.push({key:uid(),member,amount:Number(formField(paymentForm,'amount').value),date:formField(paymentForm,'date').value,note:formField(paymentForm,'note').value.trim(),reversed:false});
  m.paid = true; el                   ('paymentDialog').close(); void persist();
});
function navigate(next        )       {
  page = next; const title = next[0].toUpperCase()+next.slice(1);
  document.querySelectorAll                   ('.nav').forEach(link=>{
    const active = link.dataset.page===next;
    link.classList.toggle('active',active);
    if (active) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  });
  el('crumb').textContent = title; el('pageTitle').textContent = next==='overview' ? 'Overview' : title;
  el('subtitle').textContent = next==='payments' ? 'Payment records and collection activity.' : next==='documents' ? 'Member document attachments.' : next==='members' ? 'Member details and payment status.' : 'Manage member and payment records.';
  el('stats').hidden = next!=='overview'; el('insights').hidden = next!=='overview';
  el('recordsPanel').hidden = next==='overview';
  el                   ('downloadReport').disabled = !workspaceReady;
  reportNotice.hidden = true;
  el('panelTitle').textContent = next==='payments' ? 'Payment history' : next==='documents' ? 'Document library' : 'Member directory';
  el('panelDesc').textContent = next==='payments' ? 'Recorded payments and status changes.' : next==='documents' ? 'Files attached to member records.' : 'Browse and manage community records.';
  const add = el                   ('add'); add.hidden = next==='overview'; add.textContent = next==='documents' ? '＋ Upload document' : next==='payments' ? '＋ Record payment' : '＋ Add member';
  add.disabled = !workspaceReady;
  filter.hidden = next==='payments' || next==='documents'; filter.value = 'all'; search.value = '';
  search.placeholder = 'Search '+(next==='payments'?'payments':next==='documents'?'documents':'members'); render();
}
document.querySelectorAll                   ('[data-close]').forEach(b=>b.onclick=()=>el                   (b.dataset.close || '').close());
el('add').onclick = () => page==='documents' ? uploadDocument() : page==='payments' ? payment() : edit();
el                   ('downloadReport').onclick = exportReport;
search.addEventListener('input',render); filter.addEventListener('change',render);
el                   ('inviteUsers').onclick = () => {
  inviteForm.reset();
  inviteStatus.hidden = true;
  inviteDialog.showModal();
};
inviteForm.addEventListener('submit',async event => {
  event.preventDefault();
  if (!inviteForm.reportValidity()) return;
  const submit = inviteForm.querySelector                   ('button[type="submit"]');
  if (!submit) throw new Error('The invitation submit button is missing.');
  submit.disabled = true;
  inviteStatus.hidden = true;
  try {
    const response = await apiFetch('./api/admin/invitations',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email:formField(inviteForm,'email').value.trim()})
    });
    const result = await response.json().catch(() => ({}))                                   ;
    if (!response.ok) throw new Error(result.error || result.message || 'Could not send the invitation.');
    inviteStatus.dataset.state = 'success';
    inviteStatus.textContent = result.message || 'Invitation sent.';
    inviteStatus.hidden = false;
    inviteForm.reset();
  } catch (error) {
    inviteStatus.dataset.state = 'error';
    inviteStatus.textContent = error instanceof Error ? error.message : 'Could not send the invitation.';
    inviteStatus.hidden = false;
  } finally {
    submit.disabled = false;
  }
});
el                   ('logout').onclick = () => { void signOut(); };
async function start()                {
  try {
    const saved = sessionStorage.getItem('bathlabine-session');
    if (!saved) { clearSession(); return; }
    authSession = JSON.parse(saved)               ;
    const response = await apiFetch('./api/workspace');
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}))                                   ;
      throw new Error(problem.message || problem.error || 'Could not load hosted data ('+response.status+').');
    }
    const loaded = await response.json()             ;
    if (!Array.isArray(loaded.members) || !Array.isArray(loaded.payments) || !Number.isInteger(loaded.revision)) {
      throw new Error('The database returned invalid workspace data.');
    }
    state = loaded;
    workspaceReady = true;
    await loadAdminControls();
  } catch (error) {
    el('notice').textContent = error instanceof Error ? error.message : 'Could not load the hosted workspace.';
  }
  navigate(page);
}
void start();
