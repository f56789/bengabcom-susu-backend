import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const app = Fastify({ logger: true, bodyLimit: 1_000_000 });
const { Pool } = pg;
const jwtSecret = process.env.JWT_SECRET; if (!jwtSecret || jwtSecret.length < 32) throw new Error('JWT_SECRET must be configured with at least 32 characters');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false }, max: 5 });
await app.register(cors, { origin: (origin, cb) => cb(null, !origin || (process.env.CORS_ORIGINS || '').split(',').map(s=>s.trim()).includes(origin)), credentials: true });
await app.register(jwt, { secret: jwtSecret });
const query = (sql, params=[]) => pool.query(sql, params);
const audit = (client, actor, branch, action, entity, id, details={}) => client.query('INSERT INTO audit_events(actor_id,branch_id,action,entity_type,entity_id,details) VALUES($1,$2,$3,$4,$5,$6)', [actor,branch,action,entity,id,JSON.stringify(details)]);
const schema = z.object({ email:z.string().email(), password:z.string().min(10), fullName:z.string().min(2), role:z.enum(['Super Admin','Branch Manager','Accountant','Auditor','Cashier','Read-only Auditor']), branchId:z.string().uuid().nullable().optional() });
app.get('/', async () => ({ service:'BENGABCOM SUSU AUDIT API', status:'online', health:'/healthz', apiVersion:'1.0' }));
app.get('/healthz', async () => { if (!process.env.DATABASE_URL) return { status:'ok', service:'bengabcom-susu-audit-api', database:'not_configured' }; await query('SELECT 1'); return { status:'ok', service:'bengabcom-susu-audit-api', database:'connected' }; });
app.decorate('authenticate', async function(req,reply){ try{await req.jwtVerify();}catch{return reply.code(401).send({error:'Authentication required'});} });
app.post('/auth/login', async (req, reply) => {
 const parsed=z.object({email:z.string().email(),password:z.string().min(1)}).safeParse(req.body); if(!parsed.success) return reply.code(400).send({error:'Invalid login details'});
 const {rows}=await query('SELECT id,email,password_hash,full_name,role,branch_id,is_active,email_verified FROM app_users WHERE lower(email)=lower($1)',[parsed.data.email]); const u=rows[0];
 if(!u || !u.is_active || !(await bcrypt.compare(parsed.data.password,u.password_hash))) return reply.code(401).send({error:'Email or password is incorrect'});
 if(!u.email_verified) return reply.code(403).send({error:'Email verification required'});
 const token=app.jwt.sign({sub:u.id,role:u.role,branchId:u.branch_id,email:u.email},{expiresIn:'8h'});
 return {token,user:{id:u.id,email:u.email,fullName:u.full_name,role:u.role,branchId:u.branch_id}};
});
app.post('/admin/users', {preHandler:[app.authenticate]}, async (req,reply)=>{
 if(req.user.role!=='Super Admin') return reply.code(403).send({error:'Super Admin only'});
 const p=schema.safeParse(req.body); if(!p.success) return reply.code(400).send({error:p.error.flatten()});
 const hash=await bcrypt.hash(p.data.password,12); const {rows}=await query('INSERT INTO app_users(email,password_hash,full_name,role,branch_id,email_verified) VALUES(lower($1),$2,$3,$4,$5,true) RETURNING id,email,full_name,role,branch_id',[p.data.email,hash,p.data.fullName,p.data.role,p.data.branchId??null]);
 await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,details) VALUES($1,$2,$3,$4,$5)',[req.user.sub,'user_created','app_user',rows[0].id,JSON.stringify({email:rows[0].email,role:rows[0].role})]); return reply.code(201).send(rows[0]);
});
app.get('/branches',{preHandler:[app.authenticate]},async req=>{ const p=req.user.role==='Super Admin'?[]:[req.user.branchId]; const r=await query(`SELECT id,name,status FROM branches ${p.length?'WHERE id=$1':''} ORDER BY name`,p); return r.rows; });
app.get('/customers',{preHandler:[app.authenticate]},async req=>{const branch=req.user.role==='Super Admin'?(req.query.branchId||null):req.user.branchId; const r=await query('SELECT id,branch_id AS "branchId",customer_code AS "customerCode",full_name AS "fullName",phone,email,opening_balance_pesewas AS "openingBalancePesewas",status,created_at AS "createdAt" FROM customers WHERE ($1::uuid IS NULL OR branch_id=$1) ORDER BY full_name LIMIT 500',[branch]);return r.rows;});
app.get('/deposits',{preHandler:[app.authenticate]},async req=>listFinancial('deposits',req));
app.get('/withdrawals',{preHandler:[app.authenticate]},async req=>listFinancial('withdrawals',req));
app.get('/loans',{preHandler:[app.authenticate]},async req=>{const branch=req.user.role==='Super Admin'?(req.query.branchId||null):req.user.branchId;const r=await query('SELECT id,branch_id AS "branchId",customer_id AS "customerId",principal_pesewas AS "principalPesewas",processing_fee_pesewas AS "processingFeePesewas",interest_pesewas AS "interestPesewas",repayments_pesewas AS "repaymentsPesewas",issue_date AS "issueDate",due_date AS "dueDate",status FROM loans WHERE ($1::uuid IS NULL OR branch_id=$1) ORDER BY issue_date DESC LIMIT 500',[branch]);return r.rows;});
app.get('/investment-interest',{preHandler:[app.authenticate]},async req=>{const branch=req.user.role==='Super Admin'?(req.query.branchId||null):req.user.branchId;const r=await query('SELECT id,branch_id AS "branchId",customer_id AS "customerId",amount_pesewas AS "amountPesewas",transaction_date AS "transactionDate",reference,created_at AS "createdAt" FROM investment_interest WHERE ($1::uuid IS NULL OR branch_id=$1) ORDER BY transaction_date DESC LIMIT 500',[branch]);return r.rows;});
app.get('/loan-repayments',{preHandler:[app.authenticate]},async req=>{const branch=req.user.role==='Super Admin'?(req.query.branchId||null):req.user.branchId;const r=await query('SELECT rp.id,l.branch_id AS "branchId",rp.loan_id AS "loanId",rp.amount_pesewas AS "amountPesewas",rp.repayment_date AS "repaymentDate",rp.reference,rp.created_at AS "createdAt" FROM loan_repayments rp JOIN loans l ON l.id=rp.loan_id WHERE ($1::uuid IS NULL OR l.branch_id=$1) ORDER BY rp.repayment_date DESC LIMIT 500',[branch]);return r.rows;});
app.get('/audit-events',{preHandler:[app.authenticate]},async req=>{const branch=req.user.role==='Super Admin'?(req.query.branchId||null):req.user.branchId;const r=await query('SELECT id,branch_id AS "branchId",actor_id AS "actorId",action,entity_type AS "entityType",entity_id AS "entityId",details,created_at AS "createdAt" FROM audit_events WHERE ($1::uuid IS NULL OR branch_id=$1) ORDER BY created_at DESC LIMIT 500',[branch]);return r.rows;});
app.post('/branches',{preHandler:[app.authenticate]},async(req,reply)=>{if(req.user.role!=='Super Admin')return reply.code(403).send({error:'Super Admin only'});const p=z.object({name:z.string().min(2).max(120)}).safeParse(req.body);if(!p.success)return reply.code(400).send({error:p.error.flatten()});const c=await pool.connect();try{await c.query('BEGIN');const r=await c.query('INSERT INTO branches(name,created_by) VALUES($1,$2) RETURNING id,name,status',[p.data.name,req.user.sub]);await audit(c,req.user.sub,null,'branch_created','branch',r.rows[0].id,{name:p.data.name});await c.query('COMMIT');return reply.code(201).send(r.rows[0]);}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}});
async function listFinancial(table,req){const branch=req.user.role==='Super Admin'?(req.query.branchId||null):req.user.branchId;const r=await query(`SELECT id,branch_id AS "branchId",customer_id AS "customerId",amount_pesewas AS "amountPesewas",transaction_date AS "transactionDate",payment_method AS "paymentMethod",reference,status,created_by AS "createdBy",created_at AS "createdAt" FROM ${table} WHERE ($1::uuid IS NULL OR branch_id=$1) ORDER BY transaction_date DESC LIMIT 500`,[branch]);return r.rows;}
const insertTx=table=>async(req,reply)=>{if(!['Super Admin','Branch Manager','Accountant','Cashier'].includes(req.user.role))return reply.code(403).send({error:'Insufficient role'});const p=z.object({branchId:z.string().uuid(),customerId:z.string().uuid(),amountPesewas:z.number().int().positive(),transactionDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),paymentMethod:z.string().min(2).max(40),reference:z.string().max(120).optional()}).safeParse(req.body);if(!p.success)return reply.code(400).send({error:p.error.flatten()});if(req.user.role!=='Super Admin'&&p.data.branchId!==req.user.branchId)return reply.code(403).send({error:'Branch access denied'});const c=await pool.connect();try{await c.query('BEGIN');const r=await c.query(`INSERT INTO ${table}(branch_id,customer_id,amount_pesewas,transaction_date,payment_method,reference,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,branch_id AS "branchId",customer_id AS "customerId",amount_pesewas AS "amountPesewas",transaction_date AS "transactionDate",status`,[p.data.branchId,p.data.customerId,p.data.amountPesewas,p.data.transactionDate,p.data.paymentMethod,p.data.reference||null,req.user.sub]);await audit(c,req.user.sub,p.data.branchId,`${table}_created`,table.slice(0,-1),r.rows[0].id,{amountPesewas:p.data.amountPesewas});await c.query('COMMIT');return reply.code(201).send(r.rows[0]);}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
app.post('/deposits',{preHandler:[app.authenticate]},insertTx('deposits'));
app.post('/withdrawals',{preHandler:[app.authenticate]},insertTx('withdrawals'));
app.setErrorHandler((error,req,reply)=>{req.log.error(error);reply.code(500).send({error:'Internal server error'});});
if (process.env.DATABASE_URL) { const migration=await readFile(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../migrations/001_initial.sql'),'utf8'); await query(migration); } else { throw new Error('DATABASE_URL is required'); }
await app.ready();
export default async function handler(req, res) { if (req.url.startsWith('/api/')) req.url = req.url.slice(4); app.server.emit('request', req, res); }
