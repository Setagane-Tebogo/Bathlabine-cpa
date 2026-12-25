type Doc = { name: string; data: string };
type Member = { key: string; name: string; idNumber: string; phone: string; ward: string; paid: boolean; docs: Record<string, Doc> };
type Payment = { key: string; member: string; amount: number | null; date: string; note: string; reversed: boolean };
type Workspace = { members: Member[]; payments: Payment[]; revision: number };
type WorkspaceRole = 'admin' | 'user';
type WorkspaceUser = { id: string; email: string; displayName: string; role: WorkspaceRole; emailConfirmed: boolean; lastSignInAt: string | null; isAdmin: boolean; isPrimaryAdmin: boolean; isCurrentUser: boolean };
type AuthSession = { access_token: string; refresh_token: string };
const fflate = (window as Window & {fflate:{strToU8(value:string):Uint8Array;zipSync(files:Record<string,Uint8Array>,options?:{level?:number}):Uint8Array}}).fflate;
const today = (): string => {
  const d = new Date();
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
};
const uid = (): string => globalThis.crypto?.randomUUID?.() || Date.now().toString(36)+Math.random().toString(36).slice(2);
let state: Workspace = {members:[],payments:[],revision:0};
let workspaceUsers: WorkspaceUser[] = [];
const appPages = ['overview','members','payments','documents','users'];
const requestedPage = location.pathname.replace(/\/+$/,'').split('/').pop() || 'overview';
let page = appPages.includes(requestedPage) ? requestedPage : 'overview';
let editing: string | null = null;
let editingUserId: string | null = null;
let editingPaymentId: string | null = null;
let busy = false;
let workspaceReady = false;
let isWorkspaceAdmin = false;
let currentPage = 1;
const pageSize = 25;
let authSession: AuthSession | null = null;
function el<T extends HTMLElement>(id: string): T { return document.getElementById(id) as T; }
const editor = el<HTMLDialogElement>('editor');
const memberForm = el<HTMLFormElement>('memberForm');
const paymentForm = el<HTMLFormElement>('paymentForm');
const inviteForm = el<HTMLFormElement>('inviteForm');
const inviteDialog = el<HTMLDialogElement>('inviteDialog');
const inviteStatus = el<HTMLParagraphElement>('inviteStatus');
const userEditForm = el<HTMLFormElement>('userEditForm');
const userEditDialog = el<HTMLDialogElement>('userEditDialog');
const userEditStatus = el<HTMLParagraphElement>('userEditStatus');
const userListStatus = el<HTMLParagraphElement>('userListStatus');
const reportNotice = el<HTMLParagraphElement>('reportNotice');
const appFeedback = el<HTMLDivElement>('appFeedback');
const appFeedbackMessage = el<HTMLSpanElement>('appFeedbackMessage');
const confirmDialog = el<HTMLDialogElement>('confirmDialog');
const confirmTitle = el<HTMLHeadingElement>('confirmTitle');
const confirmMessage = el<HTMLParagraphElement>('confirmMessage');
const confirmSubmit = el<HTMLButtonElement>('confirmSubmit');
const search = el<HTMLInputElement>('search');
const filter = el<HTMLSelectElement>('filter');
function formField(form: HTMLFormElement, name: string): HTMLInputElement { return form.elements.namedItem(name) as HTMLInputElement; }
function clearFormFeedback(form: HTMLFormElement): void {
  const status = form.querySelector<HTMLElement>('.form-status');
  if (status) {
    status.textContent = '';
    status.hidden = true;
  }
}
function showFormFeedback(form: HTMLFormElement, message: string): void {
  const status = form.querySelector<HTMLElement>('.form-status');
  if (!status) {
    showFeedback(message);
    return;
  }
  status.textContent = message;
  status.hidden = false;
}
function showFeedback(message: string, tone: 'error' | 'success' = 'error'): void {
  appFeedbackMessage.textContent = message;
  appFeedback.dataset.tone = tone;
  appFeedback.setAttribute('role',tone === 'error' ? 'alert' : 'status');
  appFeedback.setAttribute('aria-live',tone === 'error' ? 'assertive' : 'polite');
  appFeedback.hidden = false;
}
function confirmAction(
  message: string,
  options: {title?: string; confirmLabel?: string; destructive?: boolean} = {}
): Promise<boolean> {
  confirmTitle.textContent = options.title || 'Confirm action';
  confirmMessage.textContent = message;
  confirmSubmit.textContent = options.confirmLabel || 'Continue';
  confirmSubmit.classList.toggle('danger',options.destructive === true);
  confirmDialog.returnValue = 'cancel';
  return new Promise(resolve => {
    confirmDialog.addEventListener('close',() => resolve(confirmDialog.returnValue === 'confirm'),{once:true});
    confirmDialog.showModal();
  });
}
el<HTMLButtonElement>('dismissFeedback').addEventListener('click',() => {
  appFeedback.hidden = true;
  appFeedbackMessage.textContent = '';
});
function clearSession(): void {
  authSession = null;
  sessionStorage.removeItem('bathlabine-session');
  location.replace('./login-preview.html');
}
async function signOut(): Promise<void> {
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
async function refreshSession(): Promise<boolean> {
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
  authSession = await response.json() as AuthSession;
  sessionStorage.setItem('bathlabine-session',JSON.stringify(authSession));
  return true;
}
async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  if (!authSession?.access_token) {
    clearSession();
    throw new Error('Sign in is required.');
  }
  const headers = new Headers(init.headers);
  headers.set('Authorization','Bearer '+authSession.access_token);
  let response = await fetch(url,{...init,headers});
  if (response.status === 401 && await refreshSession()) {
    headers.set('Authorization','Bearer '+authSession!.access_token);
    response = await fetch(url,{...init,headers});
  }
  if (response.status === 401) clearSession();
  return response;
}
async function loadAdminControls(): Promise<void> {
  const notice = el<HTMLParagraphElement>('adminNotice');
  try {
    const response = await apiFetch('./api/admin/status');
    const result = await response.json().catch(() => ({})) as {isAdmin?:boolean;error?:string};
    if (!response.ok) {
      notice.textContent = result.error || 'Could not load user administration settings.';
      notice.hidden = false;
      return;
    }
    isWorkspaceAdmin = result.isAdmin === true;
    el<HTMLAnchorElement>('usersNav').hidden = !isWorkspaceAdmin;
    el<HTMLButtonElement>('inviteUsers').hidden = !isWorkspaceAdmin || page !== 'users';
    if (!isWorkspaceAdmin && page === 'users') {
      notice.textContent = 'Only the administrator can manage user accounts.';
      notice.hidden = false;
    }
  } catch (error) {
    notice.textContent = error instanceof Error ? 'User administration is unavailable: '+error.message : 'User administration is unavailable.';
    notice.hidden = false;
  }
}
async function loadUsers(): Promise<void> {
  userListStatus.textContent = 'Loading users…';
  userListStatus.hidden = false;
  try {
    const response = await apiFetch('./api/admin/users');
    const result = await response.json().catch(() => ({})) as WorkspaceUser[] | {error?:string};
    if (!response.ok) throw new Error(!Array.isArray(result) ? result.error || 'Could not load users.' : 'Could not load users.');
    if (!Array.isArray(result)) throw new Error('The server returned an invalid user list.');
    workspaceUsers = result;
    userListStatus.hidden = true;
  } catch (error) {
    userListStatus.textContent = error instanceof Error ? error.message : 'Could not load users.';
  }
}
async function persist(): Promise<void> {
  if (!workspaceReady) {
    showFeedback('Workspace data is not available. Reload and verify your access before making changes.');
    return;
  }
  if (busy) return;
  busy = true;
  try {
    const response = await apiFetch('./api/workspace',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(state)});
    if (!response.ok) {
      const problem = await response.json().catch(() => ({})) as {message?:string;error?:string;code?:string};
      if (response.status === 409 || problem.code === '40001') {
        workspaceReady = false;
        el<HTMLButtonElement>('add').disabled = true;
      }
      throw new Error(problem.message || problem.error || 'Database rejected the save ('+response.status+').');
    }
    const saved = await response.json() as {revision:number};
    state.revision = saved.revision;
    showFeedback('Changes saved.','success');
  } catch (error) {
    showFeedback(error instanceof Error ? 'Changes could not be saved: '+error.message : 'Changes could not be saved.');
  }
  finally { busy = false; render(); }
}
function textElement(tag: string, text: string, className = ''): HTMLElement {
  const node = document.createElement(tag); node.textContent = text; node.className = className; return node;
}
function cell(row: HTMLTableRowElement, value = ''): HTMLTableCellElement {
  const index = row.cells.length;
  const td = row.insertCell();
  td.textContent = value;
  const heading = row.closest('table')?.tHead?.rows[0]?.cells[index];
  if (heading) td.dataset.label = heading.textContent || '';
  return td;
}
function action(label: string, callback: () => void, extra = ''): HTMLButtonElement {
  const b = document.createElement('button'); b.className = 'action '+extra; b.textContent = label; b.onclick = callback; return b;
}
function memberName(key: string): string { return state.members.find(m=>m.key===key)?.name || 'Former member'; }
function pageRows<T>(records: T[]): T[] {
  const pageCount = Math.max(1,Math.ceil(records.length/pageSize));
  currentPage = Math.min(currentPage,pageCount);
  const start = (currentPage-1)*pageSize;
  const end = Math.min(start+pageSize,records.length);
  el('foot').textContent = records.length ? `Showing ${start+1}-${end} of ${records.length} records` : 'Showing 0 records';
  el('pagination').hidden = pageCount<=1;
  el<HTMLButtonElement>('previousPage').disabled = currentPage<=1;
  el<HTMLButtonElement>('nextPage').disabled = currentPage>=pageCount;
  el('pageIndicator').textContent = `Page ${currentPage} of ${pageCount}`;
  return records.slice(start,start+pageSize);
}
function render(): void {
  const paid = state.members.filter(m=>m.paid).length;
  el('total').textContent = String(state.members.length); el('paid').textContent = String(paid);
  el('unpaid').textContent = String(state.members.length-paid);
  const percent = state.members.length ? Math.round(paid/state.members.length*100) : 0;
  el('percent').textContent = percent+'%'; el('bar').style.width = percent+'%';
  el('progressText').textContent = paid+' of '+state.members.length+' members paid.';
  const wards = el('wards'); wards.replaceChildren();
  const counts = new Map<string,number>();
  for (const m of state.members) counts.set(m.ward,(counts.get(m.ward)||0)+1);
  for (const [ward,count] of [...counts].sort((a,b)=>b[1]-a[1]).slice(0,5)) {
    const row = textElement('div','','ward-row'); const track = textElement('div','','track'); const bar = textElement('div','');
    bar.style.width = (count/Math.max(1,...counts.values())*100)+'%'; track.append(bar);
    row.append(textElement('span',ward),track,textElement('strong',String(count))); wards.append(row);
  }
  if (!counts.size) wards.append(textElement('p','No wards yet.'));
  const headings = page === 'payments' ? ['Member','Date','Amount','Reference','Status','Actions']
    : page === 'documents' ? ['Member','Document type','File','Actions']
    : page === 'users' ? ['Name','Email','Role','Status','Last sign-in','Actions']
    : ['Member','ID number','Phone','Ward','Payment','Actions'];
  const head = el('head'); head.replaceChildren(); const hr = document.createElement('tr');
  for (const heading of headings) hr.append(textElement('th',heading)); head.append(hr);
  const rows = el<HTMLTableSectionElement>('rows'); rows.replaceChildren();
  const q = search.value.trim().toLowerCase();
  let count = 0;
  if (page === 'payments') {
    const filtered = [...state.payments].reverse().filter(payment=>
      [memberName(payment.member),payment.note,payment.date,String(payment.amount ?? ''),payment.reversed?'reversed':'recorded'].join(' ').toLowerCase().includes(q));
    count = filtered.length;
    for (const payment of pageRows(filtered)) {
      const row = rows.insertRow(); cell(row,memberName(payment.member)); cell(row,payment.date);
      cell(row,payment.amount === null ? 'Not specified' : payment.amount.toFixed(2));
      cell(row,payment.note || '—'); cell(row,payment.reversed ? 'Reversed' : 'Recorded');
      const actions = cell(row);
      if (payment.amount !== null) actions.append(action('Edit',()=>editPayment(payment)));
      actions.append(action(payment.reversed?'Restore':'Reverse',async ()=>{
        const restoring = payment.reversed;
        const confirmed = await confirmAction(
          restoring ? 'Restore this payment?' : 'Reverse this payment?',
          {title:restoring ? 'Restore payment' : 'Reverse payment',confirmLabel:restoring ? 'Restore' : 'Reverse',destructive:!restoring}
        );
        if (!confirmed) return;
        payment.reversed = !payment.reversed;
        const member = state.members.find(item=>item.key===payment.member);
        if (member) member.paid = state.payments.some(item=>item.member===member.key && !item.reversed);
        render();
        await persist();
      },payment.reversed?'':'delete'));
    }
  } else if (page === 'documents') {
    const filtered = state.members.flatMap(member=>Object.entries(member.docs)
      .filter(([kind,doc])=>[member.name,member.idNumber,member.phone,member.ward,kind,doc.name].join(' ').toLowerCase().includes(q))
      .map(([kind,doc])=>({member,kind,doc})));
    count = filtered.length;
    for (const {member,kind,doc} of pageRows(filtered)) {
      const row = rows.insertRow(); cell(row,member.name); cell(row,docLabel(kind)); cell(row,doc.name);
      cell(row).append(action('Download',()=>download(doc)),action('Delete',async ()=>{
        const confirmed = await confirmAction(
          'Delete '+doc.name+' for '+member.name+'?',
          {title:'Delete document',confirmLabel:'Delete',destructive:true}
        );
        if (!confirmed) return;
        delete member.docs[kind];
        render();
        await persist();
      },'delete'));
    }
  } else if (page === 'users') {
    const filtered = workspaceUsers.filter(user=>
      [user.displayName,user.email,user.role,user.emailConfirmed?'active':'invitation pending'].join(' ').toLowerCase().includes(q));
    count = filtered.length;
    for (const user of pageRows(filtered)) {
      const row = rows.insertRow(); cell(row,user.displayName || '—'); cell(row,user.email);
      cell(row,user.isAdmin ? 'Admin' : 'User');
      cell(row,user.isAdmin ? 'Administrator' : user.emailConfirmed || user.lastSignInAt ? 'Active' : 'Invitation pending');
      cell(row,user.lastSignInAt ? new Date(user.lastSignInAt).toLocaleDateString() : '—');
      const actions = cell(row); actions.className = 'user-actions';
      if (user.isPrimaryAdmin) actions.textContent = 'Protected primary admin';
      else if (user.isCurrentUser) actions.textContent = 'Current account';
      else actions.append(
        action('Edit',()=>editWorkspaceUser(user)),
        action('Remove access',()=>void removeWorkspaceAccess(user)),
        action('Delete account',()=>void deleteWorkspaceAccount(user),'delete')
      );
    }
  } else {
    const filtered = state.members.filter(member=>
      [member.name,member.idNumber,member.phone,member.ward,member.paid?'paid':'unpaid'].some(value=>value.toLowerCase().includes(q))
      && (filter.value === 'all' || (filter.value === 'paid') === member.paid));
    count = filtered.length;
    for (const member of pageRows(filtered)) {
      const row = rows.insertRow(); const name = cell(row); name.className = 'member';
      name.append(textElement('span',member.name.split(/\s+/).slice(0,2).map(word=>word[0]||'').join('').toUpperCase(),'initial'),document.createTextNode(member.name));
      cell(row,member.idNumber); cell(row,member.phone); cell(row,member.ward);
      const status = textElement('span',member.paid ? '✓ Paid' : '◷ Unpaid','status'+(member.paid?'':' unpaid')); cell(row).append(status);
      const actions = cell(row); const tick = document.createElement('input'); tick.type = 'checkbox'; tick.checked = member.paid;
      tick.setAttribute('aria-label','Payment received for '+member.name); tick.onchange = () => { member.paid = tick.checked;
        if (member.paid) state.payments.push({key:uid(),member:member.key,amount:null,date:today(),note:'Status marked paid',reversed:false});
        else for (const payment of state.payments.filter(payment=>payment.member===member.key)) payment.reversed = true;
        void persist();
      };
      actions.append(tick,' ',action('View',()=>detail(member)),action('Edit',()=>edit(member)),action('Delete',async ()=>{
        const confirmed = await confirmAction(
          'Delete this member and their documents? Payment history will retain the member as a former member.',
          {title:'Delete member',confirmLabel:'Delete member',destructive:true}
        );
        if (!confirmed) return;
        state.members = state.members.filter(item=>item.key!==member.key);
        render();
        await persist();
      },'delete'));
    }
  }
  if (!count) { const row = rows.insertRow(); const td = cell(row,'No records found.'); td.colSpan = headings.length; td.className = 'empty'; }
  el('count').textContent = count+' '+(count===1?'record':'records');
}
function docLabel(kind: string): string { return kind === 'idDoc' ? 'ID document' : kind === 'affidavit' ? 'Affidavit' : 'Letter'; }
function download(doc: Doc): void {
  const a = document.createElement('a'); a.href = doc.data; a.download = doc.name; a.click();
}
function xmlEscape(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'')
    .replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char] || char));
}
function excelColumn(index: number): string {
  let value = index+1;
  let name = '';
  while (value) {
    value--;
    name = String.fromCharCode(65+value%26)+name;
    value = Math.floor(value/26);
  }
  return name;
}
function worksheetXml(rows: (string|number)[][]): string {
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
function exportReport(): void {
  if (!isWorkspaceAdmin) {
    reportNotice.textContent = 'Only Admins can download the Excel report.';
    reportNotice.hidden = false;
    return;
  }
  try {
    const members: (string|number)[][] = [
      ['Member name','ID number','Phone','Ward','Payment status'],
      ...state.members.map(member=>[member.name,member.idNumber,member.phone,member.ward,member.paid?'Paid':'Unpaid'])
    ];
    const payments: (string|number)[][] = [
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
function editWorkspaceUser(user: WorkspaceUser): void {
  editingUserId = user.id;
  userEditForm.reset();
  formField(userEditForm,'displayName').value = user.displayName;
  formField(userEditForm,'email').value = user.email;
  formField(userEditForm,'role').value = user.role;
  userEditStatus.hidden = true;
  userEditDialog.showModal();
}
async function saveWorkspaceUser(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if (!userEditForm.reportValidity()) return;
  const submit = userEditForm.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!submit) throw new Error('The user edit submit button is missing.');
  if (!editingUserId) {
    userEditStatus.textContent = 'Select a user before saving changes.';
    userEditStatus.hidden = false;
    return;
  }
  const roleValue = formField(userEditForm,'role').value;
  if (roleValue !== 'admin' && roleValue !== 'user') {
    userEditStatus.textContent = 'Choose either the Admin or User role.';
    userEditStatus.hidden = false;
    return;
  }
  const role: WorkspaceRole = roleValue;
  submit.disabled = true;
  userEditStatus.hidden = true;
  try {
    const response = await apiFetch('./api/admin/users/'+encodeURIComponent(editingUserId),{
      method:'PATCH',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        displayName:formField(userEditForm,'displayName').value.trim(),
        email:formField(userEditForm,'email').value.trim(),
        role
      })
    });
    const result = await response.json().catch(() => ({})) as {message?:string;error?:string};
    if (!response.ok) throw new Error(result.error || result.message || 'Could not update user details.');
    const user = workspaceUsers.find(item=>item.id===editingUserId);
    if (user) {
      user.displayName = formField(userEditForm,'displayName').value.trim();
      user.email = formField(userEditForm,'email').value.trim().toLowerCase();
      user.role = role;
      user.isAdmin = user.role === 'admin';
    }
    userEditDialog.close();
    userListStatus.textContent = result.message || 'User details updated.';
    userListStatus.hidden = false;
    render();
  } catch (error) {
    userEditStatus.textContent = error instanceof Error ? error.message : 'Could not update user details.';
    userEditStatus.hidden = false;
  } finally {
    submit.disabled = false;
  }
}
async function changeWorkspaceUserAccess(user: WorkspaceUser, permanent: boolean): Promise<void> {
  const prompt = permanent
    ? `Permanently delete ${user.email}? This cannot be undone and also removes workspace access.`
    : `Remove ${user.email} from this workspace? Their Supabase account will remain, but they will lose access to these records.`;
  const confirmed = await confirmAction(prompt,{
    title:permanent ? 'Delete user account' : 'Remove workspace access',
    confirmLabel:permanent ? 'Delete account' : 'Remove access',
    destructive:true
  });
  if (!confirmed) return;
  userListStatus.hidden = true;
  try {
    const url = './api/admin/users/'+encodeURIComponent(user.id)+(permanent?'?permanent=true':'');
    const response = await apiFetch(url,{method:'DELETE'});
    const result = await response.json().catch(() => ({})) as {message?:string;error?:string};
    if (!response.ok) throw new Error(result.error || result.message || 'Could not update user access.');
    workspaceUsers = workspaceUsers.filter(item=>item.id!==user.id);
    render();
    userListStatus.textContent = result.message || (permanent?'Account deleted.':'Workspace access removed.');
    userListStatus.hidden = false;
  } catch (error) {
    userListStatus.textContent = error instanceof Error ? error.message : 'Could not update user access.';
    userListStatus.hidden = false;
  }
}
function removeWorkspaceAccess(user: WorkspaceUser): Promise<void> {
  return changeWorkspaceUserAccess(user,false);
}
function deleteWorkspaceAccount(user: WorkspaceUser): Promise<void> {
  return changeWorkspaceUserAccess(user,true);
}
function detail(m: Member): void {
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
  el<HTMLDialogElement>('detail').showModal();
}
function edit(m?: Member): void {
  editing = m?.key || null; memberForm.reset(); el('formTitle').textContent = m ? 'Edit member' : 'Add member';
  clearFormFeedback(memberForm);
  for (const name of ['name','idNumber','phone','ward'] as const) formField(memberForm,name).value = m?.[name] || '';
  for (const kind of ['idDoc','affidavit','letter']) el(kind+'Name').textContent = m?.docs[kind] ? 'Current: '+m.docs[kind].name : 'No file attached';
  editor.showModal();
}
function readDoc(file: File): Promise<Doc> {
  return new Promise((resolve,reject) => {
    const reader = new FileReader(); reader.onload = () => resolve({name:file.name,data:String(reader.result)});
    reader.onerror = () => reject(reader.error); reader.readAsDataURL(file);
  });
}
const uploadForm = el<HTMLFormElement>('uploadForm');
function setupMemberPicker(form: HTMLFormElement): void {
  const searchInput = formField(form,'memberSearch');
  const selectedMember = formField(form,'member');
  const picker = searchInput.closest<HTMLElement>('.member-picker')!;
  const resultsPanel = picker.querySelector<HTMLElement>('.member-picker-results')!;
  const options = picker.querySelector<HTMLElement>('[role="listbox"]')!;
  const status = picker.querySelector<HTMLElement>('.member-picker-status')!;
  const resultLimit = 50;
  const closeResults = (): void => {
    resultsPanel.hidden = true;
    searchInput.setAttribute('aria-expanded','false');
  };
  const choose = (member: Member): void => {
    selectedMember.value = member.key;
    searchInput.value = member.name+(member.idNumber ? ' — '+member.idNumber : '');
    searchInput.setCustomValidity('');
    closeResults();
    searchInput.focus();
  };
  const renderResults = (): void => {
    const terms = searchInput.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    options.replaceChildren();
    if (!terms.length) {
      status.textContent = '';
      closeResults();
      return;
    }
    const matches = state.members.filter(member => {
      const searchable = [member.name,member.idNumber,member.phone,member.ward].join(' ').toLocaleLowerCase();
      return terms.every(term => searchable.includes(term));
    });
    for (const member of matches.slice(0,resultLimit)) {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'member-option';
      option.setAttribute('role','option');
      option.textContent = member.name+(member.idNumber ? ' — '+member.idNumber : '');
      option.addEventListener('mousedown',event => event.preventDefault());
      option.addEventListener('click',() => choose(member));
      options.append(option);
    }
    status.textContent = matches.length > resultLimit
      ? 'Showing the first '+resultLimit+' of '+matches.length+' matches. Refine your search.'
      : matches.length+' '+(matches.length===1?'match':'matches');
    resultsPanel.hidden = false;
    searchInput.setAttribute('aria-expanded','true');
  };
  searchInput.addEventListener('input',() => {
    selectedMember.value = '';
    searchInput.setCustomValidity('');
    renderResults();
  });
  searchInput.addEventListener('keydown',event => {
    if (event.key==='Escape') {
      if (!resultsPanel.hidden) {
        event.preventDefault();
        closeResults();
      }
      return;
    }
    if (event.key==='ArrowDown' && !resultsPanel.hidden) {
      event.preventDefault();
      options.querySelector<HTMLButtonElement>('.member-option')?.focus();
    }
  });
  options.addEventListener('keydown',event => {
    const option = event.target instanceof HTMLButtonElement ? event.target : null;
    if (!option) return;
    const optionList = [...options.querySelectorAll<HTMLButtonElement>('.member-option')];
    const index = optionList.indexOf(option);
    if (event.key==='ArrowDown') {
      event.preventDefault();
      (optionList[index+1] || option).focus();
    } else if (event.key==='ArrowUp') {
      event.preventDefault();
      if (index===0) searchInput.focus();
      else optionList[index-1].focus();
    } else if (event.key==='Escape') {
      event.preventDefault();
      closeResults();
      searchInput.focus();
    }
  });
  picker.addEventListener('focusout',() => {
    setTimeout(() => {
      if (!picker.contains(document.activeElement)) closeResults();
    },0);
  });
}
setupMemberPicker(paymentForm);
setupMemberPicker(uploadForm);
function resetMemberPicker(form: HTMLFormElement): void {
  formField(form,'member').value = '';
  formField(form,'memberSearch').value = '';
  formField(form,'memberSearch').setCustomValidity('');
  form.querySelector<HTMLElement>('.member-picker-results')!.hidden = true;
  formField(form,'memberSearch').setAttribute('aria-expanded','false');
}
function editPayment(payment: Payment): void {
  editingPaymentId = payment.key;
  paymentForm.reset();
  resetMemberPicker(paymentForm);
  const member = state.members.find(item=>item.key===payment.member);
  const memberSearch = formField(paymentForm,'memberSearch');
  memberSearch.value = member ? member.name+(member.idNumber ? ' — '+member.idNumber : '') : 'Former member';
  memberSearch.readOnly = true;
  formField(paymentForm,'member').value = payment.member;
  formField(paymentForm,'amount').value = String(payment.amount);
  formField(paymentForm,'date').value = payment.date;
  formField(paymentForm,'note').value = payment.note;
  el('paymentFormTitle').textContent = 'Edit payment';
  el<HTMLButtonElement>('paymentSubmit').textContent = 'Save changes';
  el<HTMLDialogElement>('paymentDialog').showModal();
}
memberForm.addEventListener('submit',async event => {
  event.preventDefault(); if (busy) return;
  clearFormFeedback(memberForm);
  const values = {name:formField(memberForm,'name').value.trim(),idNumber:formField(memberForm,'idNumber').value.trim(),phone:formField(memberForm,'phone').value.trim(),ward:formField(memberForm,'ward').value.trim()};
  if (Object.values(values).some(v=>!v)) return;
  const old = state.members.find(m=>m.key===editing);
  const docs: Record<string,Doc> = {...old?.docs};
  try {
    for (const kind of ['idDoc','affidavit','letter']) {
      const file = formField(memberForm,kind).files?.[0]; if (!file) continue;
      if (file.size > 2*1024*1024 || !/\.(pdf|jpe?g|png)$/i.test(file.name)) { showFormFeedback(memberForm,'Choose a PDF, JPG or PNG up to 2 MB.'); return; }
      docs[kind] = await readDoc(file);
    }
  } catch { showFormFeedback(memberForm,'Could not read the selected file.'); return; }
  if (old) Object.assign(old,values,{docs});
  else state.members.push({key:uid(),...values,paid:false,docs});
  editor.close(); await persist();
});
function payment(): void {
  if (!state.members.length) { showFeedback('Add a member first.'); return; }
  editingPaymentId = null;
  paymentForm.reset(); clearFormFeedback(paymentForm); resetMemberPicker(paymentForm);
  formField(paymentForm,'memberSearch').readOnly = false;
  formField(paymentForm,'date').value = today();
  el('paymentFormTitle').textContent = 'Record payment';
  el<HTMLButtonElement>('paymentSubmit').textContent = 'Save payment';
  el<HTMLDialogElement>('paymentDialog').showModal();
}
function uploadDocument(): void {
  if (!state.members.length) { showFeedback('Add a member first.'); return; }
  uploadForm.reset(); clearFormFeedback(uploadForm);
  resetMemberPicker(uploadForm);
  el<HTMLDialogElement>('uploadDialog').showModal();
}
uploadForm.addEventListener('submit',async event => {
  event.preventDefault(); if (busy) return;
  clearFormFeedback(uploadForm);
  const memberId = formField(uploadForm,'member').value;
  if (!memberId) {
    const memberSearch = formField(uploadForm,'memberSearch');
    showFormFeedback(uploadForm,'Select a member from the search results.');
    memberSearch.focus();
    return;
  }
  const member = state.members.find(m=>m.key===memberId);
  const kind = formField(uploadForm,'kind').value;
  const file = formField(uploadForm,'document').files?.[0];
  if (!member || !file) return;
  if (file.size > 2*1024*1024 || !/\.(pdf|jpe?g|png)$/i.test(file.name)) {
    showFormFeedback(uploadForm,'Choose a PDF, JPG or PNG up to 2 MB.'); return;
  }
  if (member.docs[kind] && !await confirmAction(
    'Replace the existing document for this member?',
    {title:'Replace document',confirmLabel:'Replace'}
  )) return;
  try {
    const doc = await readDoc(file);
    member.docs[kind] = doc;
    el<HTMLDialogElement>('uploadDialog').close();
    await persist();
  } catch { showFormFeedback(uploadForm,'Could not read the selected file.'); }
});
paymentForm.addEventListener('submit',event => {
  event.preventDefault(); if (busy) return;
  clearFormFeedback(paymentForm);
  const memberId = formField(paymentForm,'member').value;
  if (!memberId) {
    const memberSearch = formField(paymentForm,'memberSearch');
    showFormFeedback(paymentForm,'Select a member from the search results.');
    memberSearch.focus();
    return;
  }
  const amount = Number(formField(paymentForm,'amount').value);
  const date = formField(paymentForm,'date').value;
  const note = formField(paymentForm,'note').value.trim();
  if (editingPaymentId) {
    const existing = state.payments.find(item=>item.key===editingPaymentId);
    if (!existing) return;
    existing.amount = amount;
    existing.date = date;
    existing.note = note;
  } else {
    const m = state.members.find(x=>x.key===memberId); if (!m) return;
    state.payments.push({key:uid(),member:memberId,amount,date,note,reversed:false});
    m.paid = true;
  }
  editingPaymentId = null;
  formField(paymentForm,'memberSearch').readOnly = false;
  el<HTMLDialogElement>('paymentDialog').close(); void persist();
});
function navigate(next: string): void {
  if (!appPages.includes(next)) return;
  page = next; const title = next[0].toUpperCase()+next.slice(1);
  document.querySelectorAll<HTMLAnchorElement>('.nav').forEach(link=>{
    const active = link.dataset.page===next;
    link.classList.toggle('active',active);
    if (active) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  });
  el('crumb').textContent = title; el('pageTitle').textContent = next==='overview' ? 'Overview' : title;
  el('subtitle').textContent = next==='payments' ? 'Payment records and collection activity.' : next==='documents' ? 'Member document attachments.' : next==='users' ? 'Manage accounts with access to this workspace.' : next==='members' ? 'Member details and payment status.' : 'Manage member and payment records.';
  el('stats').hidden = next!=='overview'; el('insights').hidden = next!=='overview';
  el('recordsPanel').hidden = next==='overview' || (next==='users' && !isWorkspaceAdmin);
  const reportButton = el<HTMLButtonElement>('downloadReport');
  reportButton.hidden = next==='users' || !isWorkspaceAdmin;
  reportButton.disabled = !workspaceReady;
  el<HTMLButtonElement>('inviteUsers').hidden = next!=='users' || !isWorkspaceAdmin;
  reportNotice.hidden = true;
  el('panelTitle').textContent = next==='payments' ? 'Payment history' : next==='documents' ? 'Document library' : next==='users' ? 'Workspace users' : 'Member directory';
  el('panelDesc').textContent = next==='payments' ? 'Recorded payments and status changes.' : next==='documents' ? 'Files attached to member records.' : next==='users' ? 'Accounts that can access community records.' : 'Browse and manage community records.';
  const add = el<HTMLButtonElement>('add'); add.hidden = next==='overview' || next==='users'; add.textContent = next==='documents' ? '＋ Upload document' : next==='payments' ? '＋ Record payment' : '＋ Add member';
  add.disabled = !workspaceReady;
  filter.hidden = next!=='members'; filter.value = 'all'; search.value = '';
  search.placeholder = 'Search '+(next==='payments'?'payments':next==='documents'?'documents':next==='users'?'users':'members');
  currentPage = 1;
  render();
  if (next === 'users' && isWorkspaceAdmin) {
    void loadUsers().then(() => { currentPage = 1; render(); });
  }
}
function pageFromLocation(): string {
  const route = location.pathname.replace(/\/+$/,'').split('/').pop() || 'overview';
  return appPages.includes(route) ? route : 'overview';
}
document.querySelectorAll<HTMLAnchorElement>('.nav').forEach(link => {
  link.addEventListener('click',event => {
    const next = link.dataset.page;
    if (!next || !appPages.includes(next)) return;
    event.preventDefault();
    if (next === page) return;
    history.pushState({},'',link.href);
    navigate(next);
  });
});
window.addEventListener('popstate',() => navigate(pageFromLocation()));
document.querySelectorAll<HTMLButtonElement>('[data-close]').forEach(b=>b.onclick=()=>el<HTMLDialogElement>(b.dataset.close || '').close());
el('add').onclick = () => page==='documents' ? uploadDocument() : page==='payments' ? payment() : edit();
el<HTMLButtonElement>('downloadReport').onclick = exportReport;
search.addEventListener('input',()=>{currentPage=1;render();});
filter.addEventListener('change',()=>{currentPage=1;render();});
el<HTMLButtonElement>('previousPage').onclick = () => { currentPage = Math.max(1,currentPage-1); render(); };
el<HTMLButtonElement>('nextPage').onclick = () => { currentPage++; render(); };
el<HTMLButtonElement>('inviteUsers').onclick = () => {
  inviteForm.reset();
  inviteStatus.hidden = true;
  inviteDialog.showModal();
};
userEditForm.addEventListener('submit',event=>{ void saveWorkspaceUser(event); });
inviteForm.addEventListener('submit',async event => {
  event.preventDefault();
  if (!inviteForm.reportValidity()) return;
  const submit = inviteForm.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!submit) throw new Error('The invitation submit button is missing.');
  submit.disabled = true;
  inviteStatus.hidden = true;
  try {
    const response = await apiFetch('./api/admin/invitations',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        displayName:formField(inviteForm,'displayName').value.trim(),
        email:formField(inviteForm,'email').value.trim(),
        role:formField(inviteForm,'role').value
      })
    });
    const result = await response.json().catch(() => ({})) as {message?:string;error?:string};
    if (!response.ok) throw new Error(result.error || result.message || 'Could not send the invitation.');
    inviteStatus.dataset.state = 'success';
    inviteStatus.textContent = result.message || 'Invitation sent.';
    inviteStatus.hidden = false;
    inviteForm.reset();
    if (page==='users') {
      await loadUsers();
      currentPage = 1;
      render();
    }
  } catch (error) {
    inviteStatus.dataset.state = 'error';
    inviteStatus.textContent = error instanceof Error ? error.message : 'Could not send the invitation.';
    inviteStatus.hidden = false;
  } finally {
    submit.disabled = false;
  }
});
el<HTMLButtonElement>('logout').onclick = () => { void signOut(); };
async function start(): Promise<void> {
  try {
    const saved = sessionStorage.getItem('bathlabine-session');
    if (!saved) { clearSession(); return; }
    authSession = JSON.parse(saved) as AuthSession;
    const response = await apiFetch('./api/workspace');
    if (!response.ok) {
      const problem = await response.json().catch(() => ({})) as {message?:string;error?:string};
      throw new Error(problem.message || problem.error || 'Could not load hosted data ('+response.status+').');
    }
    const loaded = await response.json() as Workspace;
    if (!Array.isArray(loaded.members) || !Array.isArray(loaded.payments) || !Number.isInteger(loaded.revision)) {
      throw new Error('The database returned invalid workspace data.');
    }
    state = loaded;
    workspaceReady = true;
    await loadAdminControls();
  } catch (error) {
    showFeedback(error instanceof Error ? error.message : 'Could not load the hosted workspace.');
  }
  navigate(page);
}
navigate(page);
void start();
