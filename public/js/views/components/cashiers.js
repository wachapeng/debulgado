// View: the "Cashier on duty" choices (POS header and Settings). The names come from the shop's
// cashier list (Settings → Cashiers, shared by all devices); who is on duty is saved per device.
import { esc } from '../../core/format.js';

export const EDIT = '__edit'; // the "Edit the cashier list…" choice on the POS

/** <option>s for a cashier dropdown. A name on duty that is no longer on the list stays choosable. */
export function cashierOptionsHtml(names = [], current = '', withEdit = false) {
  const list = current && !names.includes(current) ? [...names, current] : names;
  return `<option value="">${list.length ? '— No cashier —' : 'No cashiers yet'}</option>`
    + list.map(n => `<option value="${esc(n)}" ${n === current ? 'selected' : ''}>${esc(n)}</option>`).join('')
    + (withEdit ? `<option value="${EDIT}">${names.length ? 'Edit the cashier list…' : 'Add cashiers…'}</option>` : '');
}

/** The names on the list, each with a remove button (Settings → Cashiers). */
export function cashierListHtml(names = []) {
  if (!names.length) return '<p class="muted" style="margin:0">No names yet. Add the people who work the counter.</p>';
  return `<div class="name-chips">${names.map(n => `<span class="name-chip">${esc(n)}<button type="button" data-remove-cashier="${esc(n)}" aria-label="Remove ${esc(n)}" title="Remove">×</button></span>`).join('')}</div>`;
}
