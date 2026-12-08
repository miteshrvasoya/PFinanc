/**
 * Fixed content for the family asset map: what a family typically has to do for each kind of asset, the free "find forgotten money" guide,
 * and the rules that flag a missing or old nominee. Plain data and pure functions, so it is easy to check and keep up to date.
 * The steps are typical, not legal advice: each institution's own current list always wins, and the app says so.
 */

export const ASSET_KINDS = ['BANK_ACCOUNT', 'FIXED_DEPOSIT', 'INSURANCE', 'DEMAT', 'MUTUAL_FUND', 'EPF', 'PPF', 'NPS', 'LOAN', 'CREDIT_CARD', 'PROPERTY', 'OTHER'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export interface Checklist { title: string; who: string; steps: string[]; documents: string[]; tip?: string }

const DEATH_DOCS = ['Death certificate (original and a few copies)', 'Claimant\'s photo ID and address proof (Aadhaar, PAN)'];

export const CHECKLISTS: Record<AssetKind, Checklist> = {
  BANK_ACCOUNT: {
    title: 'Bank account', who: 'The nominee, or the legal heirs if there is no nominee',
    steps: ['Tell the branch about the death and ask for the deceased-account claim form.', 'Submit the form with the documents. A nominee usually needs less paperwork than legal heirs.', 'The bank pays the nominee, or asks for a legal heir or succession certificate (more often for larger amounts) if there is no nominee.', 'Close the account or move the balance as the bank advises. Stop any standing instructions and autopays.'],
    documents: [...DEATH_DOCS, 'Claim form from the bank', 'Account passbook or cheque book, if available', 'Legal heir certificate or succession certificate, only if there is no nominee'],
    tip: 'A bank gets one account blocked quickly if told early. Cancel autopays and subscriptions linked to it.',
  },
  FIXED_DEPOSIT: {
    title: 'Fixed deposit', who: 'The nominee, or the legal heirs',
    steps: ['Take the FD receipt or number and the death certificate to the issuing branch.', 'Ask for the deceased-depositor claim form. The FD may be closed early without penalty on death; ask the branch.', 'Submit the documents and give a bank account for the payout.'],
    documents: [...DEATH_DOCS, 'FD receipt or certificate', 'Claim form from the bank', 'Cancelled cheque of the claimant'],
  },
  INSURANCE: {
    title: 'Life or other insurance', who: 'The nominee named in the policy',
    steps: ['Tell the insurer as soon as you can. Most have a claim helpline and a claim form on their site.', 'Submit the claim form with the policy documents and the death certificate. Cause-of-death papers may be needed.', 'Keep the claim number. If the claim is not settled in reasonable time or is rejected, escalate to the insurer\'s grievance officer, then the insurance ombudsman or IRDAI\'s Bima Bharosa portal.'],
    documents: [...DEATH_DOCS, 'Original policy document or policy number', 'Claim form', 'Nominee\'s cancelled cheque', 'Hospital or police papers, if the claim needs them'],
    tip: 'Premium receipts and the policy number are the two things families most often cannot find.',
  },
  DEMAT: {
    title: 'Demat account (shares)', who: 'The nominee, or the legal heirs',
    steps: ['Contact the broker (the depository participant) with the death certificate and ask for the transmission request form.', 'The nominee, or the heirs, need their own demat account to receive the shares.', 'Submit the form with the documents. The shares are then moved to the claimant\'s demat account.', 'Do not sell from the deceased person\'s account. Do not use their login.'],
    documents: [...DEATH_DOCS, 'Transmission request form', 'Claimant\'s demat account details (client master list)', 'Latest holding statement, if available', 'Succession or legal heir papers, if there is no nominee'],
  },
  MUTUAL_FUND: {
    title: 'Mutual funds', who: 'The nominee, or the legal heirs',
    steps: ['Find which funds there are, from a consolidated account statement or MF Central.', 'Send each fund house\'s registrar (such as CAMS or KFintech) the transmission request form with the documents.', 'Units move to the claimant\'s folio, or are redeemed to their bank account.'],
    documents: [...DEATH_DOCS, 'Transmission request form', 'Claimant\'s bank details and PAN', 'Folio numbers or a statement, if available'],
  },
  EPF: {
    title: 'Provident fund (EPF)', who: 'The nominee, or the legal heirs',
    steps: ['The PF balance, the pension and the insurance benefit are usually three separate claims, filed through the EPFO member portal or the PF office.', 'Keep the UAN, the employer\'s name and the bank details of the claimant ready.', 'File the settlement claim with the death certificate and ID. A nominee recorded online (e-nomination) makes this much easier.'],
    documents: [...DEATH_DOCS, 'UAN or PF account number', 'Claim forms for the PF settlement and for family pension and insurance benefit, as they apply', 'Claimant\'s bank account proof', 'Guardian papers, if the claimant is a minor'],
    tip: 'Check that an e-nomination is on file. It is free and done on the EPFO portal.',
  },
  PPF: {
    title: 'PPF account', who: 'The nominee, or the legal heirs',
    steps: ['Contact the post office or bank branch where the account is held.', 'Submit the claim form with the death certificate and passbook. The balance is paid to the nominee or the legal heirs, and the account is closed.'],
    documents: [...DEATH_DOCS, 'PPF passbook', 'Claim form from the branch', 'Succession papers, only if there is no nominee'],
  },
  NPS: {
    title: 'NPS account', who: 'The nominee',
    steps: ['The nominee informs the Central Recordkeeping Agency (or the Point of Presence where the account was opened) of the death.', 'The nominee submits the exit request with the documents. The fund is paid to the nominee, and part may need to go into an annuity, as the rules say.'],
    documents: [...DEATH_DOCS, 'PRAN (the account number)', 'Exit or withdrawal form', 'Nominee\'s bank details'],
  },
  LOAN: {
    title: 'Loan or EMI', who: 'The co-borrower, guarantor or legal heirs',
    steps: ['Tell the lender. Do not stop EMIs without talking to them first.', 'Check whether the loan had insurance cover that clears the balance on death, and whether there is a co-borrower.', 'Ask the lender for the outstanding amount and the process for transferring or settling the loan.'],
    documents: [...DEATH_DOCS, 'Loan account number and sanction letter', 'Loan insurance policy, if any'],
  },
  CREDIT_CARD: {
    title: 'Credit card', who: 'The legal heirs or the estate',
    steps: ['Tell the card issuer and ask them to block the card and give a statement of what is outstanding.', 'Cancel autopays and subscriptions charged to it.', 'Settle or discuss the outstanding amount with the issuer using the death certificate. Ask in writing.'],
    documents: [...DEATH_DOCS, 'Card number (last 4 digits) and recent statement'],
  },
  PROPERTY: {
    title: 'Property', who: 'The legal heirs (will or succession)',
    steps: ['Find the sale deed or title papers and any will. A registered will makes this simpler.', 'Apply for mutation (change of name) in the municipal and revenue records, using the will or a legal heir or succession certificate.', 'Update the property tax, utility and society records.'],
    documents: [...DEATH_DOCS, 'Title deed or sale deed', 'Will, if any, or legal heir or succession certificate', 'Latest property tax receipt'],
    tip: 'A lawyer in your state is worth it for property. Rules differ by state and by religion.',
  },
  OTHER: {
    title: 'Other asset', who: 'The legal heirs',
    steps: ['Contact the institution, say what the asset is and ask for its claim process.', 'Keep copies of every paper you submit and note the date and the reference number.'],
    documents: [...DEATH_DOCS, 'Any papers or statements showing the holding'],
  },
};

export interface GuideItem { title: string; what: string; steps: string[]; link?: { label: string; url: string } }

/** The free "find forgotten money" guide. */
export const FORGOTTEN_MONEY: GuideItem[] = [
  { title: 'Bank deposits that went unclaimed', what: 'Savings, current and fixed deposits with no activity for years can end up with the RBI.',
    steps: ['Open the RBI\'s UDGAM portal and sign in with a mobile number.', 'Search by name and PAN, or other details the portal asks for, across participating banks.', 'If something is found, contact that bank with ID and, for a deceased person, the heir papers.'],
    link: { label: 'UDGAM (RBI)', url: 'https://udgam.rbi.org.in' } },
  { title: 'Provident fund (EPF) you forgot', what: 'Old employers each create a PF balance under your UAN. Some are never claimed.',
    steps: ['Log in to the EPFO member portal with your UAN.', 'Check the passbook for every employer. Link old accounts to the same UAN if needed.', 'Check that your bank account, KYC and nominee are filled in, then file a claim for any old balance.'],
    link: { label: 'EPFO', url: 'https://www.epfindia.gov.in' } },
  { title: 'Shares and dividends sent to IEPF', what: 'Dividends and shares left unclaimed for 7 years are moved to the Investor Education and Protection Fund.',
    steps: ['Search the IEPF site for the company and your name or folio.', 'File the claim form on the IEPF site, then send the signed forms and papers to the company\'s nodal officer.'],
    link: { label: 'IEPF', url: 'https://www.iepf.gov.in' } },
  { title: 'Mutual fund folios', what: 'Folios from old investments or a parent\'s portfolio are easy to lose track of.',
    steps: ['Use MF Central, or ask CAMS or KFintech for a consolidated statement with your PAN and mobile number.', 'Update KYC, bank and nominee on each folio you find, or start a transmission claim for a deceased holder.'],
    link: { label: 'MF Central', url: 'https://www.mfcentral.com' } },
  { title: 'Insurance policies and unclaimed maturity', what: 'Policies bought years ago, or by a parent, may have matured or have a claim waiting.',
    steps: ['Search old emails, bank statements (look for premium debits) and papers for insurer names.', 'Ask each insurer for a policy status with the name and date of birth, and check their unclaimed amounts page.', 'If an insurer is not helping, raise it on IRDAI\'s Bima Bharosa grievance portal.'],
    link: { label: 'Bima Bharosa (IRDAI)', url: 'https://bimabharosa.irdai.gov.in' } },
  { title: 'Small ones people forget', what: 'Security deposits, old wallet balances, small savings and post office accounts.',
    steps: ['Check old rental deposits and utility or telecom refunds.', 'Look in old post office savings (RD, NSC, KVP) papers and the passbooks in a drawer.', 'Check old wallet and prepaid card balances before they lapse.'] },
];

// ── gaps: what to fix in the map ─────────────────────────────────────────────
export interface AssetLike {
  kind: AssetKind; nominee_status: 'NOMINATED' | 'NONE' | 'UNKNOWN'; nominee_name?: string | null; nominee_updated_on?: string | null; documents_location?: string | null;
}
export interface Gap { code: 'NO_NOMINEE' | 'NOMINEE_UNKNOWN' | 'NOMINEE_OUTDATED' | 'NOMINEE_DATE_UNKNOWN' | 'NOMINEE_NAME_MISSING' | 'NO_DOCUMENTS_LOCATION'; severity: 'high' | 'medium' | 'low'; text: string }

/** Kinds where a nominee is a normal thing to have. Loans and cards have borrowers, not nominees. */
export const NOMINEE_KINDS: AssetKind[] = ['BANK_ACCOUNT', 'FIXED_DEPOSIT', 'INSURANCE', 'DEMAT', 'MUTUAL_FUND', 'EPF', 'PPF', 'NPS'];
export const NOMINEE_REVIEW_YEARS = 5;

export function assetGaps(a: AssetLike, today: string): Gap[] {
  const gaps: Gap[] = [];
  if (NOMINEE_KINDS.includes(a.kind)) {
    if (a.nominee_status === 'NONE') gaps.push({ code: 'NO_NOMINEE', severity: 'high', text: 'No nominee. Without one, the family needs legal heir or succession papers, which takes longer. Add a nominee with the institution.' });
    else if (a.nominee_status === 'UNKNOWN') gaps.push({ code: 'NOMINEE_UNKNOWN', severity: 'high', text: 'Not sure if there is a nominee. Check with the institution and update this entry.' });
    else {
      if (!a.nominee_name) gaps.push({ code: 'NOMINEE_NAME_MISSING', severity: 'low', text: 'Write down who the nominee is, so the family knows who should claim.' });
      if (!a.nominee_updated_on) gaps.push({ code: 'NOMINEE_DATE_UNKNOWN', severity: 'medium', text: 'You have not noted when the nominee was set. If it was long ago, review it.' });
      else {
        const years = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${a.nominee_updated_on}T00:00:00Z`)) / (365.25 * 86_400_000);
        if (years >= NOMINEE_REVIEW_YEARS) gaps.push({ code: 'NOMINEE_OUTDATED', severity: 'medium', text: `The nominee was set ${Math.floor(years)} years ago. Marriage, children or a death in the family can make it out of date. Review it.` });
      }
    }
  }
  if ((a.kind === 'INSURANCE' || a.kind === 'PROPERTY') && !a.documents_location) {
    gaps.push({ code: 'NO_DOCUMENTS_LOCATION', severity: 'low', text: 'Note where the original papers are kept (locker, cupboard, lawyer).' });
  }
  return gaps;
}

export const SEVERITY_RANK = { high: 0, medium: 1, low: 2 } as const;
