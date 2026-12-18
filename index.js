const express = require('express');
const cors = require('cors');
const Database = require('better-sqlite3');

const app = express();
const db = new Database('fargo.db');

app.use(cors());
app.use(express.json());

// 1. Setup SQLite Tables
db.exec(`
CREATE TABLE IF NOT EXISTS account_state (
id INTEGER PRIMARY KEY CHECK (id = 1),
checking_balance REAL NOT NULL,
savings_balance REAL NOT NULL,
card_frozen INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS transactions (
id INTEGER PRIMARY KEY AUTOINCREMENT,
title TEXT NOT NULL,
amount REAL NOT NULL,
type TEXT NOT NULL,
date TEXT NOT NULL
);
`);

// Seed initial Fargo data if empty
const existing = db.prepare('SELECT id FROM account_state WHERE id = 1').get();
if (!existing) {
db.prepare('INSERT INTO account_state (id, checking_balance, savings_balance, card_frozen) VALUES (1, 4250.00, 12800.00, 0)').run();
const insertTx = db.prepare('INSERT INTO transactions (title, amount, type, date) VALUES (?, ?, ?, ?)');
insertTx.run('Direct Deposit - Payroll', 2450.00, 'credit', 'Dec 15, 2026');
insertTx.run('Whole Foods Market', -84.20, 'debit', 'Dec 16, 2026');
insertTx.run('Zelle Transfer - Alex M.', -120.00, 'debit', 'Dec 17, 2026');
}

// 2. Get Current Account State & Transactions
app.get('/api/account', (req, res) => {
const state = db.prepare('SELECT checking_balance, savings_balance, card_frozen FROM account_state WHERE id = 1').get();
const transactions = db.prepare('SELECT * FROM transactions ORDER BY id DESC').all();
res.json({
checkingBalance: state.checking_balance,
savingsBalance: state.savings_balance,
cardFrozen: Boolean(state.card_frozen),
transactions,
});
});

// 3. Toggle Card Freeze
app.post('/api/card/freeze', (req, res) => {
const { cardFrozen } = req.body;
db.prepare('UPDATE account_state SET card_frozen = ? WHERE id = 1').run(cardFrozen ? 1 : 0);
res.json({ success: true, cardFrozen: Boolean(cardFrozen) });
});

// 4. Process Send, Deposit, or Internal Move
app.post('/api/transaction', (req, res) => {
const { action, recipient, routingNumber, amount, moveDirection } = req.body;
const numAmount = parseFloat(amount);

if (isNaN(numAmount) || numAmount <= 0) {
return res.status(400).json({ error: 'Invalid amount' });
}

const state = db.prepare('SELECT checking_balance, savings_balance FROM account_state WHERE id = 1').get();
let checking = state.checking_balance;
let savings = state.savings_balance;
let title = '';
let txAmount = numAmount;
let type = 'credit';

if (action === 'send') {
if (!recipient || numAmount > checking) {
return res.status(400).json({ error: 'Insufficient funds or missing recipient' });
}
checking = Number((checking - numAmount).toFixed(2));
title = `ACH Transfer to ${recipient} (ABA ${routingNumber})`;
txAmount = -numAmount;
type = 'debit';
} else if (action === 'deposit') {
checking = Number((checking + numAmount).toFixed(2));
title = 'Mobile Check / ACH Deposit';
txAmount = numAmount;
type = 'credit';
} else if (action === 'move') {
if (moveDirection === 'toSavings') {
if (numAmount > checking) return res.status(400).json({ error: 'Insufficient checking funds' });
checking = Number((checking - numAmount).toFixed(2));
savings = Number((savings + numAmount).toFixed(2));
title = 'Internal Transfer to Savings •••• 9104';
txAmount = -numAmount;
type = 'debit';
} else {
if (numAmount > savings) return res.status(400).json({ error: 'Insufficient savings funds' });
savings = Number((savings - numAmount).toFixed(2));
checking = Number((checking + numAmount).toFixed(2));
title = 'Internal Transfer from Savings •••• 9104';
txAmount = numAmount;
type = 'credit';
}
} else {
return res.status(400).json({ error: 'Unknown action' });
}

db.prepare('UPDATE account_state SET checking_balance = ?, savings_balance = ? WHERE id = 1').run(checking, savings);
db.prepare('INSERT INTO transactions (title, amount, type, date) VALUES (?, ?, ?, ?)').run(title, txAmount, type, 'Today');

const updatedTransactions = db.prepare('SELECT * FROM transactions ORDER BY id DESC').all();
res.json({
checkingBalance: checking,
savingsBalance: savings,
transactions: updatedTransactions,
});
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Fargo backend running on http://localhost:${PORT}`));

