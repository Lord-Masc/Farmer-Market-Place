import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import { adminCostParamsFetch, adminCreateCostParams, adminUpdateCostParams } from '../../services/escrowApi';

// Admin cost parameters (Stage 3, module B): the net-earnings
// assumptions (transport, packaging, platform fee per quintal;
// commission + wastage %). There is NO official dataset for these —
// they are platform estimates, set by an admin, labelled "estimated"
// everywhere they are shown. A PATCH never overwrites: it versions
// (new row, version+1; the old row stays for audit). The server
// enforces admin-only access; a 403 here only changes the message.
// Money is stored in paise per quintal; the form edits rupees.
const FIELDS = [
  { key: 'transport_paise_per_quintal', label: 'Transport', unit: '₹/quintal', kind: 'paise' },
  { key: 'packaging_paise_per_quintal', label: 'Packaging', unit: '₹/quintal', kind: 'paise' },
  { key: 'platform_fee_paise_per_quintal', label: 'Platform fee', unit: '₹/quintal', kind: 'paise' },
  { key: 'commission_pct', label: 'Commission', unit: '%', kind: 'pct' },
  { key: 'wastage_pct', label: 'Wastage', unit: '%', kind: 'pct' },
];

const toForm = (row) => Object.fromEntries(FIELDS.map(({ key, kind }) => [
  key, row[key] == null ? '' : (kind === 'paise' ? String(row[key] / 100) : String(row[key])),
]));

const toBody = (form) => {
  const body = {};
  for (const { key, kind } of FIELDS) {
    const v = Number(form[key]);
    if (form[key] === '' || Number.isNaN(v) || v < 0) return { error: `${key} must be a number >= 0.` };
    body[key] = kind === 'paise' ? Math.round(v * 100) : v;
  }
  return { body };
};

function CostParamRow({ row, onSaved }) {
  const [form, setForm] = useState(() => toForm(row));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState('');

  const save = async () => {
    const { body, error: validationError } = toBody(form);
    if (validationError) { setError(validationError); return; }
    setSaving(true);
    setError('');
    setSaved('');
    try {
      const res = await adminUpdateCostParams(row.id, body);
      setSaved(`Saved — now v${res.param?.version ?? ''}.`);
      if (onSaved) onSaved();
    } catch (err) {
      setError(err.message || 'Could not save cost parameters.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="bg-white rounded-[24px] p-6 shadow-sm mb-6">
      <div className="flex flex-wrap items-baseline gap-3 mb-1">
        <h2 className="font-playfair text-xl font-bold text-green-deep">
          {row.state || 'All states'}{row.commodity_class ? ` · ${row.commodity_class}` : ' · All commodities'}
        </h2>
        <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase bg-green-fresh/10 text-green-fresh">v{row.version} · current</span>
      </div>
      <p className="text-sm text-gray-500 mb-6">Estimated values — not official data. Saving versions the row; the old version stays for audit.</p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {FIELDS.map(({ key, label, unit }) => (
          <div key={key}>
            <label className="text-xs font-bold uppercase text-gray-600" htmlFor={`${row.id}-${key}`}>{label} ({unit})</label>
            <input
              id={`${row.id}-${key}`}
              type="number"
              min="0"
              step="0.01"
              className="w-full bg-cream rounded-xl p-4 mt-1 font-bold"
              value={form[key]}
              onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
            />
          </div>
        ))}
      </div>
      {error && <p aria-live="polite" className="text-sm text-red-600 mt-4">{error}</p>}
      {saved && <p aria-live="polite" className="text-sm font-bold text-green-mid mt-4">{saved}</p>}
      <button
        type="button"
        onClick={() => void save()}
        disabled={saving}
        className="mt-4 bg-green-deep text-white font-black py-3 px-8 rounded-xl disabled:opacity-50"
      >
        {saving ? 'Saving...' : 'Save new version'}
      </button>
    </section>
  );
}

const CostParams = () => {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();

  const [params, setParams] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [forbidden, setForbidden] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState(() => ({ ...toForm({}), state: '', commodity_class: '' }));
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!user && !authLoading) navigate('/login');
  }, [user, authLoading, navigate]);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await adminCostParamsFetch();
      setParams(res.params || []);
    } catch (err) {
      if (err.status === 403) setForbidden(true);
      else setError(err.message || 'Could not load cost parameters.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    void load();
  }, [user]);

  const create = async () => {
    const { body, error: validationError } = toBody(createForm);
    if (validationError) { setCreateError(validationError); return; }
    setCreating(true);
    setCreateError('');
    try {
      await adminCreateCostParams({
        ...body,
        state: createForm.state.trim() || null,
        commodity_class: createForm.commodity_class.trim() || null,
      });
      setShowCreate(false);
      setCreateForm({ ...toForm({}), state: '', commodity_class: '' });
      await load();
    } catch (err) {
      setCreateError(err.message || 'Could not create cost parameters.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="min-h-screen font-dmsans bg-cream">
      <Navbar />
      <main className="wayfind pt-32 pb-20 px-[5%] max-w-[1400px] mx-auto">
        <header className="mb-10">
          <h1 className="font-playfair text-4xl font-black text-green-deep mb-2">Cost parameters</h1>
          <p className="text-[#4a4a4a] text-lg">FairPrice net-earnings assumptions (estimated). One current row per scope; saving creates a new version.</p>
        </header>

        {forbidden ? (
          <p className="py-20 text-center text-gray-500 font-medium">You don&apos;t have access to this page.</p>
        ) : loading ? (
          <p className="text-center py-20 text-gray-600 italic">Loading cost parameters...</p>
        ) : error ? (
          <p className="py-20 text-center text-red-600">{error}</p>
        ) : (
          <>
            {params.length === 0 && (
              <p className="text-gray-500 font-medium mb-6">No cost parameters yet — create the first set below.</p>
            )}
            {params.map((row) => (
              <CostParamRow key={row.id} row={row} onSaved={() => void load()} />
            ))}

            {showCreate ? (
              <section className="bg-white rounded-[24px] p-6 shadow-sm mb-6">
                <h2 className="font-playfair text-xl font-bold text-green-deep mb-6">New scope</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                  <div>
                    <label className="text-xs font-bold uppercase text-gray-600" htmlFor="new-state">State (blank = all states)</label>
                    <input id="new-state" type="text" className="w-full bg-cream rounded-xl p-4 mt-1 font-bold" value={createForm.state} onChange={(e) => setCreateForm((f) => ({ ...f, state: e.target.value }))} />
                  </div>
                  <div>
                    <label className="text-xs font-bold uppercase text-gray-600" htmlFor="new-class">Commodity class (blank = all)</label>
                    <input id="new-class" type="text" className="w-full bg-cream rounded-xl p-4 mt-1 font-bold" value={createForm.commodity_class} onChange={(e) => setCreateForm((f) => ({ ...f, commodity_class: e.target.value }))} />
                  </div>
                  {FIELDS.map(({ key, label, unit }) => (
                    <div key={key}>
                      <label className="text-xs font-bold uppercase text-gray-600" htmlFor={`new-${key}`}>{label} ({unit})</label>
                      <input
                        id={`new-${key}`}
                        type="number"
                        min="0"
                        step="0.01"
                        className="w-full bg-cream rounded-xl p-4 mt-1 font-bold"
                        value={createForm[key]}
                        onChange={(e) => setCreateForm((f) => ({ ...f, [key]: e.target.value }))}
                      />
                    </div>
                  ))}
                </div>
                {createError && <p aria-live="polite" className="text-sm text-red-600 mb-4">{createError}</p>}
                <div className="flex gap-3">
                  <button type="button" onClick={() => void create()} disabled={creating} className="bg-green-deep text-white font-black py-3 px-8 rounded-xl disabled:opacity-50">
                    {creating ? 'Creating...' : 'Create parameters'}
                  </button>
                  <button type="button" onClick={() => setShowCreate(false)} className="bg-white border-2 border-green-deep/10 text-green-deep font-bold px-6 py-3 rounded-xl">Cancel</button>
                </div>
              </section>
            ) : (
              <button type="button" onClick={() => setShowCreate(true)} className="bg-white border-2 border-green-deep/10 text-green-deep font-bold px-6 py-3 rounded-xl">
                Add a scope
              </button>
            )}
          </>
        )}
      </main>
      <Footer />
    </div>
  );
};

export default CostParams;
