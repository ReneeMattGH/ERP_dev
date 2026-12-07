/* ============================================================
   Trade Flow ERP — people: employees, attendance, leave, payroll
   ============================================================ */
'use strict';

function activeEmployees() {
  return db.employees.filter(e => e.status !== 'Inactive' && e.status !== 'Resigned');
}
function daysInMonth(ym) {
  if (!ym) return 0;
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}
function monthNow() { return todayISO().slice(0, 7); }

/* ---------------- employees ---------------- */
crudPage({
  id: 'employees', coll: 'employees', title: 'Employees', singular: 'Employee', idPrefix: 'EMP',
  subtitle: 'People on payroll. Sales persons must be linked to an employee.',
  searchPlaceholder: 'Search code, name, department, designation…', empty: 'Add your first employee to run attendance and payroll.',
  wideForm: true,
  idFor: o => (o.code || uid('EMP')),
  columns: [
    { label: 'Employee', render: e => `<div class="cell-main">${esc(e.name)}</div><div class="cell-sub">${esc(e.code)}</div>` },
    { label: 'Department', render: e => `${esc(e.department || '—')}<div class="cell-sub">${esc(e.designation || '')}</div>` },
    { label: 'Joined', render: e => fmtDate(e.joiningDate) },
    { label: 'Contact', render: e => `${esc(e.mobile || '—')}<div class="cell-sub">${esc(e.email || '')}</div>` },
    { label: 'Monthly gross', align: 'num', render: e => money(num(e.basic) + num(e.hra) + num(e.allowance)) },
    { label: 'Status', render: e => badge(e.status || 'Active') }
  ],
  exportColumns: [{ label: 'Code' }, { label: 'Name' }, { label: 'Department' }, { label: 'Designation' }, { label: 'Joining' }, { label: 'Mobile' }, { label: 'Basic' }, { label: 'HRA' }, { label: 'Allowance' }],
  exportRow: e => [e.code, e.name, e.department, e.designation, e.joiningDate, e.mobile, e.basic, e.hra, e.allowance],
  searchText: e => [e.code, e.name, e.department, e.designation, e.mobile, e.email].join(' '),
  form: e => `
    ${F.row(F.input('code', 'Employee code', e ? e.code : uniqueCode('employees', 'EMP'), { req: true }) + F.input('name', 'Full name', e ? e.name : '', { req: true }))}
    ${F.row(F.input('department', 'Department', e ? e.department : '', { placeholder: 'Sales, Accounts, Stores…' }) + F.input('designation', 'Designation', e ? e.designation : ''))}
    ${F.row(F.input('joiningDate', 'Joining date', e ? e.joiningDate : todayISO(), { type: 'date' }) +
      F.select('employmentType', 'Employment type', e ? e.employmentType : 'Permanent', ['Permanent', 'Probation', 'Contract', 'Temporary', 'Intern']))}
    ${F.row(F.input('mobile', 'Mobile', e ? e.mobile : '') + F.input('email', 'Email', e ? e.email : '', { type: 'email' }))}
    ${F.row(F.input('dob', 'Date of birth', e ? e.dob : '', { type: 'date' }) + F.input('bank', 'Bank account', e ? e.bank : ''))}
    ${F.row(F.input('pan', 'PAN', e ? e.pan : '') + F.input('uan', 'UAN', e ? e.uan : ''))}
    <div class="card-head" style="margin:12px 0 8px"><h3>Salary structure (monthly)</h3></div>
    ${F.row(F.input('basic', 'Basic', e ? e.basic : 0, { type: 'number', step: '0.01', min: 0 }) + F.input('hra', 'HRA', e ? e.hra : 0, { type: 'number', step: '0.01', min: 0 }))}
    ${F.row(F.input('allowance', 'Other allowance', e ? e.allowance : 0, { type: 'number', step: '0.01', min: 0 }) + F.input('pt', 'Professional tax', e ? e.pt : 0, { type: 'number', step: '0.01', min: 0 }))}
    ${F.row(F.input('pfPct', 'PF %', e ? e.pfPct : 0, { type: 'number', step: '0.01', min: 0 }) + F.input('esiPct', 'ESI %', e ? e.esiPct : 0, { type: 'number', step: '0.01', min: 0 }))}
    ${F.row(F.select('status', 'Status', e ? e.status : 'Active', ['Active', 'Inactive', 'Resigned']) + '')}
    ${F.textarea('address', 'Address', e ? e.address : '', { rows: 2 })}`,
  read: f => ({
    code: v(f, 'code'), name: v(f, 'name'), department: v(f, 'department'), designation: v(f, 'designation'),
    joiningDate: v(f, 'joiningDate'), employmentType: v(f, 'employmentType'), mobile: v(f, 'mobile'), email: v(f, 'email'),
    dob: v(f, 'dob'), bank: v(f, 'bank'), pan: v(f, 'pan'), uan: v(f, 'uan'),
    basic: nv(f, 'basic'), hra: nv(f, 'hra'), allowance: nv(f, 'allowance'), pt: nv(f, 'pt'),
    pfPct: nv(f, 'pfPct'), esiPct: nv(f, 'esiPct'), status: v(f, 'status') || 'Active', address: v(f, 'address')
  }),
  validate: (o, e) => {
    if (!o.code || !o.name) throw new Error('Employee code and name are required.');
    if (db.employees.some(x => norm(x.code) === norm(o.code) && x.id !== o.id)) throw new Error('That employee code already exists.');
  },
  guardDelete: e => {
    if (db.salesPersons.some(s => s.employeeId === e.id)) return 'This employee is a sales person. Remove that link first.';
    return null;
  }
});

/* ---------------- attendance ---------------- */
App.register('attendance', {
  title: 'Attendance',
  render(root) {
    let date = todayISO(), dept = '', q = '';
    const draw = () => {
      const emps = activeEmployees().filter(e => (!dept || e.department === dept) && (!q || (e.code + ' ' + e.name).toLowerCase().includes(norm(q))));
      const marked = db.attendance.filter(a => a.date === date);
      const depts = [...new Set(activeEmployees().map(e => e.department).filter(Boolean))].sort();
      root.innerHTML = `${head('Attendance', 'Mark daily attendance. Payroll uses these records to calculate payable days.', '<button class="btn btn-primary" data-save>Save attendance</button>')}
        <div class="card"><div class="filter-bar">
          <label class="field" style="margin:0"><span>Date</span><input id="atDate" type="date" value="${date}"/></label>
          <label class="field" style="margin:0"><span>Department</span><select id="atDept"><option value="">All departments</option>${depts.map(d => `<option ${d === dept ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
          <label class="field" style="margin:0"><span>Search</span><input id="atSearch" value="${esc(q)}" placeholder="Code or name"/></label>
          <label class="field" style="margin:0"><span>Default for unmarked</span><select id="atDefault">${['Present', 'Absent', 'Half Day', 'Leave', 'Holiday', 'Week Off'].map(s => `<option>${s}</option>`).join('')}</select></label>
        </div></div>
        <div class="card" style="padding:0;overflow:hidden;margin-top:16px">
          <div class="table-wrap" style="border:0"><table>
            <thead><tr><th>Employee</th><th>Department</th><th>Status</th><th>In</th><th>Out</th><th>Remarks</th></tr></thead>
            <tbody id="atBody">${emps.map(e => {
              const rec = marked.find(a => a.employeeId === e.id) || {};
              return `<tr data-emp="${e.id}">
                <td><div class="cell-main">${esc(e.name)}</div><div class="cell-sub">${esc(e.code)}</div></td>
                <td>${esc(e.department || '—')}</td>
                <td><select data-status style="max-width:130px">${['Present', 'Absent', 'Half Day', 'Leave', 'Holiday', 'Week Off'].map(s => `<option ${rec.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
                <td><input data-in type="time" value="${esc(rec.inTime || '')}" style="max-width:120px"/></td>
                <td><input data-out type="time" value="${esc(rec.outTime || '')}" style="max-width:120px"/></td>
                <td><input data-remarks value="${esc(rec.remarks || '')}" placeholder="Optional"/></td></tr>`;
            }).join('') || `<tr><td colspan="6">${UI.empty('No employees', 'Add employees to mark attendance.')}</td></tr>`}</tbody></table></div>
        </div>
        <p class="muted" style="margin-top:10px">${marked.length} record${marked.length === 1 ? '' : 's'} already saved for ${fmtDate(date)}.</p>`;

      root.querySelector('#atDate').addEventListener('change', e => { date = e.target.value || todayISO(); draw(); });
      root.querySelector('#atDept').addEventListener('change', e => { dept = e.target.value; draw(); });
      root.querySelector('#atSearch').addEventListener('input', debounce(e => { q = e.target.value; draw(); }, 140));
      root.querySelector('[data-save]').addEventListener('click', () => {
        const rows = root.querySelectorAll('#atBody tr[data-emp]');
        if (!rows.length) { UI.toast('Nothing to save.', 'bad'); return; }
        rows.forEach(tr => {
          const employeeId = tr.dataset.emp;
          const rec = {
            employeeId, date,
            status: tr.querySelector('[data-status]').value,
            inTime: tr.querySelector('[data-in]').value,
            outTime: tr.querySelector('[data-out]').value,
            remarks: tr.querySelector('[data-remarks]').value.trim()
          };
          const i = db.attendance.findIndex(a => a.employeeId === employeeId && a.date === date);
          if (i >= 0) db.attendance[i] = { ...db.attendance[i], ...rec };
          else db.attendance.push({ id: uid('ATT'), ...rec });
        });
        Audit.log('SAVE', 'Attendance', date, rows.length + ' employees');
        save(); draw(); UI.toast('Attendance saved.', 'ok');
      });
    };
    draw();
  }
});

/* ---------------- leave ---------------- */
App.register('leave', {
  title: 'Leave',
  render(root) {
    let statusFilter = '';
    const draw = () => {
      const rows = db.leaves.slice().reverse().filter(l => !statusFilter || l.status === statusFilter);
      root.innerHTML = `${head('Leave', 'Leave requests with approval. Approved leave counts as paid days in payroll.', '<button class="btn btn-primary" data-new>New leave request</button>')}
        <div class="card"><div class="filter-bar">
          <label class="field" style="margin:0"><span>Status</span><select id="lvStatus"><option value="">All statuses</option>${['Pending', 'Approved', 'Rejected', 'Cancelled'].map(s => `<option ${s === statusFilter ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
        </div></div>
        <div class="card" style="padding:0;overflow:hidden;margin-top:16px">
          <div class="table-wrap" style="border:0"><table>
            <thead><tr><th>Employee</th><th>Type</th><th>From</th><th>To</th><th class="num">Days</th><th>Reason</th><th>Status</th><th class="num">Actions</th></tr></thead>
            <tbody>${rows.map(l => `<tr>
              <td>${esc(nameOf('employees', l.employeeId) || '—')}</td>
              <td>${esc(l.type)}</td><td>${fmtDate(l.from)}</td><td>${fmtDate(l.to)}</td>
              <td class="num">${qtyFmt(l.days)}</td><td class="cell-sub">${esc(l.reason || '')}</td>
              <td>${badge(l.status)}</td>
              <td><div class="row-actions">
                ${l.status === 'Pending' ? `<button class="btn btn-ghost btn-sm" data-approve="${l.id}">Approve</button><button class="btn btn-ghost btn-sm" data-reject="${l.id}">Reject</button>` : ''}
                <button class="btn btn-danger btn-sm" data-del="${l.id}">Delete</button></div></td></tr>`).join('') || `<tr><td colspan="8">${UI.empty('No leave requests')}</td></tr>`}</tbody></table></div>
        </div>`;

      root.querySelector('#lvStatus').addEventListener('change', e => { statusFilter = e.target.value; draw(); });
      root.querySelector('[data-new]').addEventListener('click', () => {
        const emps = activeEmployees();
        if (!emps.length) { UI.toast('Add employees first.', 'bad'); return; }
        UI.openModal({
          title: 'New leave request', submitLabel: 'Submit request',
          body: `${F.select('employeeId', 'Employee', emps[0].id, emps.map(e => ({ value: e.id, label: `${e.code} — ${e.name}` })), { req: true })}
            ${F.row(F.select('type', 'Leave type', 'Casual Leave', ['Casual Leave', 'Sick Leave', 'Earned Leave', 'Privilege Leave', 'Loss of pay', 'Other']) +
              F.select('status', 'Status', 'Pending', ['Pending', 'Approved']))}
            ${F.row(F.input('from', 'From', todayISO(), { type: 'date', req: true }) + F.input('to', 'To', todayISO(), { type: 'date', req: true }))}
            ${F.textarea('reason', 'Reason', '', { rows: 2 })}`,
          onSubmit(f) {
            const from = v(f, 'from'), to = v(f, 'to');
            const days = daysBetween(from, to) + 1;
            if (days <= 0) throw new Error('The end date must be on or after the start date.');
            db.leaves.push({ id: uid('LV'), employeeId: v(f, 'employeeId'), type: v(f, 'type'), from, to, days, reason: v(f, 'reason'), status: v(f, 'status') });
            Audit.log('CREATE', 'Leave', nameOf('employees', v(f, 'employeeId')), days + ' days');
            save(); draw(); UI.toast('Leave request saved.', 'ok');
          }
        });
      });
      root.querySelector('tbody').addEventListener('click', async e => {
        const ap = e.target.closest('[data-approve]'), rj = e.target.closest('[data-reject]'), dl = e.target.closest('[data-del]');
        if (ap || rj) {
          const l = db.leaves.find(x => x.id === (ap || rj).dataset[ap ? 'approve' : 'reject']);
          l.status = ap ? 'Approved' : 'Rejected';
          Audit.log(ap ? 'APPROVE' : 'REJECT', 'Leave', nameOf('employees', l.employeeId), '');
          save(); draw(); UI.toast('Leave ' + l.status.toLowerCase() + '.', 'ok');
        }
        if (dl) {
          const l = db.leaves.find(x => x.id === dl.dataset.del);
          if (!(await UI.confirm('Delete this leave request?', { confirmLabel: 'Delete' }))) return;
          db.leaves = db.leaves.filter(x => x.id !== l.id); save(); draw();
        }
      });
    };
    draw();
  }
});

/* ---------------- payroll ---------------- */
function payrollRowFor(emp, ym) {
  const total = daysInMonth(ym);
  const records = db.attendance.filter(a => a.employeeId === emp.id && a.date.startsWith(ym));
  let payable;
  if (!records.length) payable = total;
  else payable = sum(records, r => ['Present', 'Holiday', 'Week Off', 'Leave'].includes(r.status) ? 1 : r.status === 'Half Day' ? 0.5 : 0);
  payable = Math.min(total, Math.max(0, payable));
  const gross = num(emp.basic) + num(emp.hra) + num(emp.allowance);
  const factor = total ? payable / total : 0;
  const prorated = r2(gross * factor);
  const pf = r2(prorated * num(emp.pfPct) / 100);
  const esi = r2(prorated * num(emp.esiPct) / 100);
  const pt = r2(num(emp.pt));
  const net = r2(prorated - pf - esi - pt);
  return { employeeId: emp.id, month: ym, workingDays: total, payableDays: payable, gross: prorated, pf, esi, pt, net };
}
App.register('payroll', {
  title: 'Payroll',
  render(root) {
    let ym = monthNow(), dept = '';
    const draw = () => {
      const emps = activeEmployees().filter(e => !dept || e.department === dept);
      const rows = emps.map(e => {
        const saved = db.payroll.find(p => p.employeeId === e.id && p.month === ym);
        const calc = payrollRowFor(e, ym);
        return { emp: e, rec: saved || calc, saved: !!saved };
      });
      const totalNet = r2(sum(rows, r => r.rec.net));
      const depts = [...new Set(activeEmployees().map(e => e.department).filter(Boolean))].sort();

      root.innerHTML = `${head('Payroll', 'Generated from salary structure and attendance. Nothing posts to accounts automatically.', '<button class="btn btn-primary" data-gen>Generate / update payroll</button>')}
        <div class="card"><div class="filter-bar">
          <label class="field" style="margin:0"><span>Month</span><input id="prMonth" type="month" value="${ym}"/></label>
          <label class="field" style="margin:0"><span>Department</span><select id="prDept"><option value="">All departments</option>${depts.map(d => `<option ${d === dept ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
        </div></div>
        <div class="cols-3" style="margin:16px 0">
          ${stat('Employees', rows.length, 'active')}
          ${stat('Total net pay', money0(totalNet), fmtDate(ym + '-01').slice(3))}
          ${stat('Generated', rows.filter(r => r.saved).length, 'saved records')}
        </div>
        <div class="card" style="padding:0;overflow:hidden">
          <div class="table-wrap" style="border:0"><table>
            <thead><tr><th>Employee</th><th class="num">Days</th><th class="num">Gross</th><th class="num">PF</th><th class="num">ESI</th><th class="num">PT</th><th class="num">Net pay</th><th>Status</th><th class="num">Actions</th></tr></thead>
            <tbody>${rows.map(r => `<tr>
              <td><div class="cell-main">${esc(r.emp.name)}</div><div class="cell-sub">${esc(r.emp.code)} · ${esc(r.emp.department || '')}</div></td>
              <td class="num">${qtyFmt(r.rec.payableDays)} / ${r.rec.workingDays}</td>
              <td class="num">${money(r.rec.gross)}</td><td class="num">${money(r.rec.pf)}</td><td class="num">${money(r.rec.esi)}</td><td class="num">${money(r.rec.pt)}</td>
              <td class="num"><b>${money(r.rec.net)}</b></td>
              <td>${r.saved ? badge(r.rec.status || 'Draft') : '<span class="badge">Not generated</span>'}</td>
              <td>${r.saved ? `<div class="row-actions"><button class="btn btn-ghost btn-sm" data-status="${r.rec.id}:Processed">Process</button><button class="btn btn-ghost btn-sm" data-status="${r.rec.id}:Paid">Mark paid</button></div>` : ''}</td></tr>`).join('') || `<tr><td colspan="9">${UI.empty('No employees to pay')}</td></tr>`}</tbody>
            <tfoot><tr><td colspan="6">Total net pay</td><td class="num">${money(totalNet)}</td><td colspan="2"></td></tr></tfoot>
          </table></div>
        </div>`;

      root.querySelector('#prMonth').addEventListener('change', e => { ym = e.target.value || monthNow(); draw(); });
      root.querySelector('#prDept').addEventListener('change', e => { dept = e.target.value; draw(); });
      root.querySelector('[data-gen]').addEventListener('click', () => {
        if (!emps.length) { UI.toast('No employees in this view.', 'bad'); return; }
        emps.forEach(e => {
          const calc = payrollRowFor(e, ym);
          const i = db.payroll.findIndex(p => p.employeeId === e.id && p.month === ym);
          if (i >= 0) db.payroll[i] = { ...db.payroll[i], ...calc };
          else db.payroll.push({ id: uid('PAY'), ...calc, status: 'Draft' });
        });
        Audit.log('GENERATE', 'Payroll', ym, emps.length + ' employees');
        save(); draw(); UI.toast('Payroll generated.', 'ok');
      });
      root.querySelector('tbody').addEventListener('click', e => {
        const b = e.target.closest('[data-status]');
        if (!b) return;
        const [id, status] = b.dataset.status.split(':');
        const p = db.payroll.find(x => x.id === id);
        if (!p) return;
        p.status = status;
        Audit.log('UPDATE', 'Payroll', ym, status);
        save(); draw(); UI.toast('Payroll marked ' + status.toLowerCase() + '.', 'ok');
      });
    };
    draw();
  }
});
