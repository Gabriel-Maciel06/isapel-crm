/**
 * Regras de pontuação da Arena (correção de 2026-12-14):
 * - "contato" = só anotações reais (histórico automático não pontua)
 * - soltar o card na mesma coluna não grava histórico
 */
const assert = require('assert');
const CRM = require('../js/crm-backend.js');

let ok = 0, total = 0;
function test(nome, fn) {
  total++;
  try { fn(); ok++; console.log(`  ✅ [PASS] ${nome}`); }
  catch (e) { console.error(`  ❌ [FAIL] ${nome}\n     ${e.message}`); }
}
const pontosDe = (lista, vid) => lista.find(r => r.vendedorId === vid);

const base = (id, vid, estagio, historico, extra = {}) =>
  ({ id, vendedorId: vid, estagio, valorProposta: 0, historico, ...extra });

test('histórico automático (cadastro e mudança de estágio) não conta como contato', () => {
  const leads = [base('a', 'maciel', 'qualificacao', [
    { tipo: 'cadastro' },
    { tipo: 'mudanca_estagio', estagioDe: 'novo', estagioPara: 'qualificacao' },
    { tipo: 'mudanca_estagio', estagioDe: 'qualificacao', estagioPara: 'proposta' },
    { tipo: 'mudanca_estagio', estagioDe: 'proposta', estagioPara: 'qualificacao' }
  ])];
  const r = pontosDe(CRM.calcularMetricasArena('todos', leads), 'maciel');
  assert.strictEqual(r.totalContatos, 0);
  assert.strictEqual(r.pontuacaoGeral, 10); // só o cadastro do lead
});

test('cada anotação real vale 15 pontos', () => {
  const leads = [base('a', 'fernanda', 'novo', [
    { tipo: 'cadastro' }, { tipo: 'anotacao', descricao: 'liguei' }, { tipo: 'anotacao', descricao: 'mandei proposta' }
  ])];
  const r = pontosDe(CRM.calcularMetricasArena('todos', leads), 'fernanda');
  assert.strictEqual(r.totalContatos, 2);
  assert.strictEqual(r.pontuacaoGeral, 10 + 30);
});

test('vai-e-volta de card não muda a pontuação', () => {
  const antes = [base('a', 'caio', 'proposta', [{ tipo: 'cadastro' }])];
  const depois = [base('a', 'caio', 'proposta', [
    { tipo: 'cadastro' },
    ...Array.from({ length: 50 }, (_, i) => ({ tipo: 'mudanca_estagio', estagioDe: i % 2 ? 'qualificacao' : 'proposta', estagioPara: i % 2 ? 'proposta' : 'qualificacao' }))
  ])];
  assert.strictEqual(
    pontosDe(CRM.calcularMetricasArena('todos', depois), 'caio').pontuacaoGeral,
    pontosDe(CRM.calcularMetricasArena('todos', antes), 'caio').pontuacaoGeral
  );
});

test('lead antigo sem histórico, mas com observação, vale 1 anotação', () => {
  const leads = [base('a', 'albert', 'novo', [], { observacoes: 'cliente pediu retorno' })];
  assert.strictEqual(pontosDe(CRM.calcularMetricasArena('todos', leads), 'albert').totalContatos, 1);
});

test('soltar o card na mesma coluna não grava histórico', () => {
  CRM.definirLeads([base('x1', 'daniel', 'proposta', [{ tipo: 'cadastro' }], { telefone: '11999990000', nome: 'Teste' })], { forcarSubstituicao: true });
  CRM.moverEstagioLead('x1', 'proposta');
  CRM.moverEstagioLead('x1', 'proposta');
  const lead = CRM.obterLeadPorId('x1');
  assert.strictEqual(lead.historico.length, 1);
});

test('mudança real de estágio continua registrada no histórico e conta o estágio', () => {
  CRM.moverEstagioLead('x1', 'negociacao');
  const lead = CRM.obterLeadPorId('x1');
  assert.strictEqual(lead.historico.length, 2);
  assert.strictEqual(lead.historico[1].tipo, 'mudanca_estagio');
  const r = pontosDe(CRM.calcularMetricasArena('todos', [lead]), 'daniel');
  assert.strictEqual(r.pontuacaoGeral, 10 + 40);
});

console.log(`\n${ok}/${total} testes de pontuação passaram`);
if (ok !== total) process.exit(1);
