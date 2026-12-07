/**
 * Second batch, written with different wording after the first parser pass and scored BEFORE any tuning
 * (23 of 25 on the first run; the two misses were "used for/at"). Kept as regression cases now.
 */
export interface Compact { s: string; b: string; e: { f: boolean; a?: number; d?: 'DEBIT' | 'CREDIT'; t?: string; acc?: string; ref?: string } }
export const SMS_CORPUS_B: Compact[] = [
 { s: 'VM-HDFCBK-S', b: 'Rs 2,000.00 has been debited from your account XXXXXXXX1234 on 12-09-2026 at 14:05 for UPI to Mr Sharma. Ref No 623456789012', e: { f: true, a: 2000, d: 'DEBIT', acc: '1234', ref: '623456789012' } },
 { s: 'VM-PHONEP-S', b: 'UPI: Rs.75.00 paid to BIGBASKET via PhonePe. Txn ID T2609151234567890 on 15-09-26', e: { f: true, a: 75, d: 'DEBIT' } },
 { s: 'VM-SBICRD-S', b: 'Your SBI Credit Card ending 4455 has been used for Rs 2,300.50 at BOOKMYSHOW on 14/09/26', e: { f: true, a: 2300.5, d: 'DEBIT', acc: '4455' } },
 { s: 'VM-PYTMPB-S', b: 'Amount of Rs 450 has been debited from your Paytm Payments Bank a/c for recharge', e: { f: true, a: 450, d: 'DEBIT' } },
 { s: 'VM-ICICIT-S', b: 'Transaction of INR 640.00 at SPOTIFY on ICICI Bank Card XX9999 was successful on 12-Sep-26.', e: { f: true, a: 640, d: 'DEBIT', acc: '9999' } },
 { s: 'VM-SBIINB-S', b: 'INR 15,000.00 credited to your a/c no. XX3333 on 03-09-2026 through IMPS from ANIL KAPOOR. Ref 623456000111', e: { f: true, a: 15000, d: 'CREDIT', acc: '3333', ref: '623456000111' } },
 { s: 'VM-HDFCBK-S', b: 'Dear Customer, Rs.3,500.00 is debited from A/c XXXX0987 for ATM cash withdrawal at Mumbai', e: { f: true, a: 3500, d: 'DEBIT', t: 'WITHDRAWAL', acc: '0987' } },
 { s: 'VM-HDFCBK-S', b: 'Rs 99.00 debited towards Netflix autopay mandate from A/c XX1234. UMN 123456@icici', e: { f: true, a: 99, d: 'DEBIT', acc: '1234' } },
 { s: 'VM-PNBSMS-S', b: 'Cheque no 123456 for Rs 10,000.00 deposited in your A/c XX1234 on 12-Sep-26', e: { f: true, a: 10000, d: 'CREDIT', acc: '1234' } },
 { s: 'VM-SBIINB-S', b: 'Your a/c XX1234 has been credited by Rs.5,00,000.00 on 05-09-26 towards FD maturity.', e: { f: true, a: 500000, d: 'CREDIT', acc: '1234' } },
 { s: 'VM-HDFCBK-S', b: 'A/c *1234 debited INR 480.00 on 01-09-26. Info: ACH D- Bajaj Finance Ltd-12345678. Avl Bal INR 20,000.00', e: { f: true, a: 480, d: 'DEBIT', acc: '1234' } },
 { s: 'VM-PAYTMB-S', b: 'Dear customer, win up to Rs 10,000 cashback. Pay your electricity bill via UPI and get Rs 50 back. T&C apply', e: { f: false } },
 { s: 'VM-HDFCBK-S', b: 'Use 654321 as your OTP to approve payment of Rs 2,300 at AMAZON.', e: { f: false } },
 { s: 'VM-HDFCBK-S', b: 'Alert: Rs 20,000.00 transferred from your A/c XX1234 to A/c XX5678 (own account) on 10-Sep-26', e: { f: true, a: 20000, d: 'DEBIT', t: 'TRANSFER', acc: '1234' } },
 { s: 'VM-HDFCBK-S', b: 'Rs.100.00 credited to A/c XX1234 on 13-09-26 as UPI cashback.', e: { f: true, a: 100, d: 'CREDIT', acc: '1234' } },
 { s: 'VM-AMAZPY-S', b: 'Your Amazon Pay balance has been debited by Rs 250 for order 123-456', e: { f: true, a: 250, d: 'DEBIT' } },
 { s: 'VM-HDFCBK-S', b: 'Salary Rs 52,000.00 credited to your account XX1234 on 01-09-26', e: { f: true, a: 52000, d: 'CREDIT', acc: '1234' } },
 { s: 'VM-HDFCBK-S', b: 'Sent Rs.1,00,000.00 from HDFC Bank A/c XX1234 to ABC TRADERS Ref 623456000222', e: { f: true, a: 100000, d: 'DEBIT', acc: '1234', ref: '623456000222' } },
 { s: 'VM-KOTAKB-S', b: 'Rs 500.00 debited A/c XX1234 on 10-09-26 and credited to SWIGGY (UPI Ref 623456000333). Bal Rs 2,000.00', e: { f: true, a: 500, d: 'DEBIT', acc: '1234', ref: '623456000333' } },
 { s: 'VM-KOTAKB-S', b: 'Money Received! Rs 1,500.00 received from RAHUL in your A/c XX1234', e: { f: true, a: 1500, d: 'CREDIT', acc: '1234' } },
 { s: 'VM-HDFCBK-S', b: 'Your A/c XX1234 is debited with Rs 70.00 for SMS charges on 05-Sep-26', e: { f: true, a: 70, d: 'DEBIT', t: 'FEE' } },
 { s: 'VM-HDFCBK-S', b: 'Rs 8,000.00 payment due on 10-Sep for your credit card. Pay now to avoid late fee.', e: { f: false } },
 { s: 'VM-HDFCBK-S', b: 'Rs 1,200.00 used for UPI mandate at HOTSTAR from A/c XX1234 on 11-09-26', e: { f: true, a: 1200, d: 'DEBIT', acc: '1234' } },
 { s: 'VM-HDFCBK-S', b: 'INR 1,000.00 spent on card XX1234 at SHELL PETROL on 14-09-26 12:30. Avl Limit INR 50,000.00', e: { f: true, a: 1000, d: 'DEBIT', acc: '1234' } },
 { s: 'VM-SBIINB-S', b: 'A/c XX1234 credited Rs.1500.00 by UPI/623456000444/RAHUL on 12-09-26', e: { f: true, a: 1500, d: 'CREDIT', acc: '1234', ref: '623456000444' } },
];
