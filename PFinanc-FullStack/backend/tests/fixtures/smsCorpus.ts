/**
 * Synthetic SMS messages modelled on the formats Indian banks, cards, UPI apps, wallets and brokers commonly send.
 * They are written from the typical wording, not copied from real customers, and real senders vary by bank and
 * change over time: treat this as a regression net, not proof that every real message parses.
 */
export interface SmsCase {
  name: string;
  sender: string;
  body: string;
  /** Expected parse. `financial: false` means it must be ignored. Omitted fields are not asserted. */
  expect: {
    financial: boolean;
    amount?: number; currency?: string; direction?: 'DEBIT' | 'CREDIT'; type?: string;
    account?: string | null; merchant?: RegExp | null; ref?: string | null; flags?: string[]; date?: string;
  };
}

export const SMS_CORPUS: SmsCase[] = [
  // ── Bank / UPI debits ──
  { name: 'HDFC UPI sent', sender: 'VM-HDFCBK-S', body: 'Sent Rs.250.00 From HDFC Bank A/C *4521 To SWIGGY On 15/09/26 Ref 625012345678 Not You? Call 18002586161/SMS BLOCK UPI to 7308080808', expect: { financial: true, amount: 250, direction: 'DEBIT', type: 'EXPENSE', account: '4521', merchant: /^SWIGGY$/i, ref: '625012345678', date: '2026-09-15' } },
  { name: 'SBI UPI without currency symbol', sender: 'AX-SBIINB-S', body: 'Dear UPI user A/C X4521 debited by 850.0 on date 15Sep26 trf to RAMESH KUMAR Refno 625012345678. If not u? call 1800111109. -SBI', expect: { financial: true, amount: 850, direction: 'DEBIT', type: 'EXPENSE', account: '4521', merchant: /RAMESH KUMAR/i, ref: '625012345678', date: '2026-09-15' } },
  { name: 'ICICI debit with 3-digit account and payee credited', sender: 'JD-ICICIT-S', body: 'ICICI Bank Acct XX523 debited for Rs 1,200.00 on 15-Sep-26; SWIGGY credited. UPI:625012345678. Call 18002662 for dispute.', expect: { financial: true, amount: 1200, direction: 'DEBIT', type: 'EXPENSE', account: '523', ref: '625012345678', date: '2026-09-15' } },
  { name: 'Axis slash-format UPI', sender: 'AX-AXISBK-S', body: 'INR 2,500.00 debited A/c no. XX6789 15-09-26 14:23:11 UPI/P2M/625012345678/AMAZON PAY Not you? SMS BLOCK 6789 to 919951860002 -Axis Bank', expect: { financial: true, amount: 2500, direction: 'DEBIT', type: 'EXPENSE', account: '6789', merchant: /AMAZON PAY/i, ref: '625012345678' } },
  { name: 'Kotak UPI to VPA', sender: 'VK-KOTAKB-S', body: 'Sent Rs.500.00 from Kotak Bank AC X1234 to rahul@ybl on 15-09-26.UPI Ref 625012345678. Not you, https://kotak.com/KBANKT/Fraud', expect: { financial: true, amount: 500, direction: 'DEBIT', type: 'EXPENSE', account: '1234', merchant: /rahul@ybl/i, ref: '625012345678' } },
  { name: 'Debit and credit in one message (debit wins)', sender: 'VM-HDFCBK-S', body: 'Rs.150.00 debited from a/c **1234 and credited to a/c **5678 via UPI Ref 123456789012 (Chai Wala)', expect: { financial: true, amount: 150, direction: 'DEBIT', account: '1234', ref: '123456789012' } },
  { name: 'Dr/Cr style', sender: 'VM-BOIIND-S', body: 'A/c XX1234 Dr. INR 500.00 on 12-Sep-26 Info: POS/AMAZON. Avl Bal INR 4,500.00', expect: { financial: true, amount: 500, direction: 'DEBIT', account: '1234', merchant: /AMAZON/i } },
  { name: 'EMI via mandate', sender: 'VM-HDFCBK-S', body: 'Rs 12,500.00 debited from A/c XX1234 on 05-Sep-26 towards EMI for loan A/c 98765432. Avl bal Rs 30,000.00', expect: { financial: true, amount: 12500, direction: 'DEBIT', account: '1234' } },
  { name: 'Insurance premium', sender: 'VM-HDFCBK-S', body: 'Premium of Rs 12,000.00 debited from A/c XX1234 for policy LIC 123456789 on 08-Sep-26.', expect: { financial: true, amount: 12000, direction: 'DEBIT', account: '1234' } },
  { name: 'Bill paid via UPI', sender: 'VM-HDFCBK-S', body: 'Your electricity bill of Rs 1,450.00 paid successfully via UPI. Ref 123456789012', expect: { financial: true, amount: 1450, direction: 'DEBIT', ref: '123456789012' } },
  { name: 'Amount written with trailing /-', sender: 'VM-UCOBNK-S', body: 'A/c XX1234 debited Rs 1,500/- on 11-09-26 by UPI to DMART. Ref 623456789012', expect: { financial: true, amount: 1500, direction: 'DEBIT', account: '1234', merchant: /DMART/i } },
  { name: 'Sent via UPI to VPA', sender: 'VM-PNBSMS-S', body: 'Rs 250 sent via UPI from your A/c XX1234 to VPA zomato@icici on 13-09-26. UPI Ref 623456789099', expect: { financial: true, amount: 250, direction: 'DEBIT', merchant: /zomato@icici/i, ref: '623456789099' } },
  { name: 'Lakh grouping', sender: 'VM-HDFCBK-S', body: 'Rs.1,25,000.00 debited from A/c XX1234 on 10-Sep-26 NEFT to ACME BUILDERS. Avl Bal Rs 5,00,000.00', expect: { financial: true, amount: 125000, direction: 'DEBIT' } },

  // ── Bank credits ──
  { name: 'HDFC credit alert', sender: 'VM-HDFCBK-S', body: 'Credit Alert! Rs.25,000.00 credited to HDFC Bank A/c XX9988 on 15-09-26 from VPA rahul@oksbi (UPI 625098765432)', expect: { financial: true, amount: 25000, direction: 'CREDIT', type: 'INCOME', account: '9988', merchant: /rahul@oksbi/i, ref: '625098765432' } },
  { name: 'Credit by named sender', sender: 'ICICIB', body: 'INR 25,000 credited to A/c XX9988 by John Doe. Ref ABC987654.', expect: { financial: true, amount: 25000, direction: 'CREDIT', type: 'INCOME', account: '9988', merchant: /John Doe/i, ref: 'ABC987654' } },
  { name: 'Salary credit ignores the balance', sender: 'VM-HDFCBK-S', body: 'Your A/c XX1234 is credited with INR 85,000.00 on 01-Sep-26 by NEFT-ACME CORP SALARY. Avl Bal INR 1,02,345.67', expect: { financial: true, amount: 85000, direction: 'CREDIT', type: 'INCOME', account: '1234', merchant: /ACME CORP/i, date: '2026-09-01' } },
  { name: 'NEFT credit', sender: 'VM-SBIINB-S', body: 'Rs.10,000.00 credited to your A/c XX1234 on 12-Sep-26 by NEFT-N123456789-PRIYA SHARMA', expect: { financial: true, amount: 10000, direction: 'CREDIT', merchant: /PRIYA SHARMA/i, ref: 'N123456789' } },
  { name: 'Received in account', sender: 'VM-KOTAKB-S', body: 'Received Rs.300.00 in your A/c XX1234 from rahul@ybl on 14-09-26. UPI Ref 623456789055', expect: { financial: true, amount: 300, direction: 'CREDIT', type: 'INCOME', merchant: /rahul@ybl/i } },
  { name: 'Refund', sender: 'VM-HDFCBK-S', body: 'Refund of Rs 799.00 from FLIPKART credited to A/c XX1234 on 14-Sep-26', expect: { financial: true, amount: 799, direction: 'CREDIT', type: 'REFUND', account: '1234' } },
  { name: 'Reversal after failed UPI', sender: 'VM-HDFCBK-S', body: 'Rs 500.00 reversed to your A/c XX1234 for failed UPI txn Ref 123456789012.', expect: { financial: true, amount: 500, direction: 'CREDIT', type: 'REFUND', ref: '123456789012' } },
  { name: 'Dividend credit', sender: 'VM-HDFCBK-S', body: 'Dividend of Rs 1,250.00 for TCS credited to your A/c XX1234 on 20-Sep-26.', expect: { financial: true, amount: 1250, direction: 'CREDIT', type: 'INCOME', account: '1234' } },
  { name: 'Interest credit', sender: 'VM-HDFCBK-S', body: 'Interest of Rs 250.00 credited to your A/c XX1234 on 30-Sep-26. Avl Bal Rs 45,250.00', expect: { financial: true, amount: 250, direction: 'CREDIT', type: 'INCOME' } },

  // ── Cards ──
  { name: 'HDFC credit card spend', sender: 'VM-HDFCBK-S', body: 'Rs.1234.00 spent on HDFC Bank CREDIT Card XX1234 at AMAZON on 15-09-2026 14:20:11. Avl Lmt: Rs.98766.00', expect: { financial: true, amount: 1234, direction: 'DEBIT', type: 'EXPENSE', account: '1234', merchant: /^AMAZON$/i } },
  { name: 'ICICI card spend (merchant after date)', sender: 'JD-ICICIT-S', body: 'INR 3,499.00 spent using ICICI Bank Card XX7777 on 15-Sep-26 on MYNTRA. Avl Limit: INR 1,20,000.00. If not you, call 18002662.', expect: { financial: true, amount: 3499, direction: 'DEBIT', account: '7777', merchant: /MYNTRA/i } },
  { name: 'Foreign currency card spend', sender: 'VM-HDFCBK-S', body: 'USD 10.00 spent on HDFC Bank Card XX1234 at NETFLIX.COM on 15-09-26.', expect: { financial: true, amount: 10, currency: 'USD', direction: 'DEBIT', account: '1234' } },
  { name: 'Credit card bill payment received', sender: 'VM-HDFCBK-S', body: 'Payment of Rs 5,000.00 received on your HDFC Bank Credit Card XX1234 on 10-Sep-26. Thank you.', expect: { financial: true, amount: 5000, direction: 'CREDIT', type: 'TRANSFER', account: '1234' } },
  { name: 'Bank debit for credit card bill', sender: 'VM-HDFCBK-S', body: 'Rs 5,000.00 debited from A/c XX4321 on 10-Sep-26 towards HDFC Credit Card bill payment. Ref 623456780000', expect: { financial: true, amount: 5000, direction: 'DEBIT', type: 'TRANSFER', account: '4321' } },
  { name: 'Card charge fee', sender: 'VM-HDFCBK-S', body: 'Rs 590.00 debited from A/c XX1234 on 01-Sep-26 towards annual card fee + GST.', expect: { financial: true, amount: 590, direction: 'DEBIT', type: 'FEE' } },

  // ── Cash, wallets, tolls ──
  { name: 'ATM withdrawal ignores the balance', sender: 'VM-HDFCBK-S', body: 'Rs 5,000.00 withdrawn from A/c XX1234 at ATM-HDFC BANK on 15-09-26. Avl Bal Rs 45,000.00', expect: { financial: true, amount: 5000, direction: 'DEBIT', type: 'WITHDRAWAL', account: '1234' } },
  { name: 'Paytm wallet payment', sender: 'VM-PAYTMB-S', body: 'Paid Rs 120 to Chai Point from Paytm Wallet. Balance Rs 500.', expect: { financial: true, amount: 120, direction: 'DEBIT', merchant: /Chai Point/i } },
  { name: 'FASTag toll', sender: 'VM-NHAIFT-S', body: 'Rs 85.00 deducted from FASTag wallet for toll at XYZ plaza on 12-09-26.', expect: { financial: true, amount: 85, direction: 'DEBIT', merchant: /XYZ plaza/i } },

  // ── Investments ──
  { name: 'Mutual fund SIP debit', sender: 'VM-HDFCBK-S', body: 'SIP of Rs 5,000.00 for Parag Parikh Flexi Cap debited from A/c XX1234 on 05-Sep-26.', expect: { financial: true, amount: 5000, direction: 'DEBIT', account: '1234', flags: ['INVESTMENT'] } },
  { name: 'Bank debit to broker', sender: 'VM-HDFCBK-S', body: 'Sent Rs.10000.00 From HDFC Bank A/C *1234 To ZERODHA BROKING LTD On 15/09/26 Ref 625012345999', expect: { financial: true, amount: 10000, direction: 'DEBIT', account: '1234', flags: ['INVESTMENT'] } },
  { name: 'Broker fund-add notice (ledger side)', sender: 'VM-ZERODH-S', body: 'Zerodha: Rs 10,000.00 has been added to your trading account (Client ID AB1234) via UPI on 15-Sep-26.', expect: { financial: false } },
  { name: 'Broker trade confirmation', sender: 'VM-ZERODH-S', body: 'Dear Client, your order to BUY 10 RELIANCE @ Rs 2,500.00 has been executed on NSE. Contract note will follow.', expect: { financial: false } },
  { name: 'Broker payout to bank (bank leg)', sender: 'VM-HDFCBK-S', body: 'Rs.20,000.00 credited to HDFC Bank A/c XX1234 on 16-09-26 by IMPS-ZERODHA BROKING payout Ref 625012346000', expect: { financial: true, amount: 20000, direction: 'CREDIT', account: '1234', flags: ['INVESTMENT'] } },

  // ── Must be ignored ──
  { name: 'OTP', sender: 'VM-HDFCBK-S', body: '123456 is your OTP for txn of Rs 850.00 at AMAZON. Do not share it with anyone.', expect: { financial: false } },
  { name: 'Promotional cashback', sender: 'VM-PAYTMB-S', body: 'Get Rs 500 cashback on your first UPI payment! Use code PAY500. T&C apply.', expect: { financial: false } },
  { name: 'Loan offer', sender: 'VM-BAJAJF-S', body: 'Pre-approved loan of Rs 5,00,000 for you! Apply now and get it credited in 10 minutes. T&C apply.', expect: { financial: false } },
  { name: 'Credit card statement / bill due', sender: 'VM-HDFCBK-S', body: 'Your HDFC Bank Credit Card statement for XX1234 is generated. Total due Rs 12,345.00, min due Rs 617.00 by 05-Oct-26. Pay now.', expect: { financial: false } },
  { name: 'Balance enquiry', sender: 'VM-HDFCBK-S', body: 'Your A/c XX1234 balance is Rs 45,000.00 as on 15-Sep-26.', expect: { financial: false } },
  { name: 'Failed UPI transaction', sender: 'VM-HDFCBK-S', body: 'Your UPI txn of Rs 500.00 to SWIGGY has failed. Amount, if debited, will be refunded in 3-5 days.', expect: { financial: false } },
  { name: 'Declined card transaction', sender: 'VM-HDFCBK-S', body: 'Your txn of INR 2,000.00 at AMAZON on card XX1234 was declined due to insufficient funds.', expect: { financial: false } },
  { name: 'Upcoming mandate', sender: 'VM-HDFCBK-S', body: 'Rs 999.00 will be debited on 20-Sep-26 from A/c XX1234 for your NETFLIX subscription mandate.', expect: { financial: false } },
  { name: 'Collect request', sender: 'VM-PAYTMB-S', body: 'SWIGGY has requested Rs 300.00 from you on UPI. Open your app to approve or decline.', expect: { financial: false } },
  { name: 'Request received acknowledgement', sender: 'VM-HDFCBK-S', body: 'We have received your request for a cheque book. It will reach you in 5 working days. Rs 0 charges.', expect: { financial: false } },
  { name: 'Friend texting about money', sender: '+919876543210', body: 'I paid Rs 500 for the tickets, will give you the rest later', expect: { financial: false } },
  { name: 'Delivery notification', sender: 'VM-AMAZON-S', body: 'Your order of Rs 1,299.00 has been shipped and will arrive tomorrow.', expect: { financial: false } },
];
