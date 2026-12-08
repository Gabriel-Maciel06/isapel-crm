/**
 * tests/test-backend-m1.js
 * Teste Unitário Abrangente do Milestone M1 - Backend & Data Layer
 * CRM Isapel Papéis v1.2.0
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');

console.log('🧪 Iniciando Testes Automatizados do Milestone M1 (Backend & Data Layer)...\n');

// Mock browser globals for Node.js
const eventLog = [];
global.window = {
  dispatchEvent: (evt) => {
    eventLog.push(evt);
    return true;
  }
};
global.CustomEvent = class {
  constructor(type, init = {}) {
    this.type = type;
    this.detail = init.detail;
  }
};

// localStorage simulado (o módulo de auth lê a sessão daqui)
const armazenamento = new Map();
global.localStorage = {
  getItem: (k) => (armazenamento.has(k) ? armazenamento.get(k) : null),
  setItem: (k, v) => armazenamento.set(k, String(v)),
  removeItem: (k) => armazenamento.delete(k)
};

const mockFetchCalls = [];
// Simulação do Supabase Auth: contas de teste (nenhuma senha real do CRM aqui)
const SENHA_TESTE = 'senha-de-teste';
const CONTAS_TESTE = {
  'maciel@isapel.crm': { id: 'u-maciel', login: 'maciel', nome: 'Gabriel Maciel', perfil: 'vendedor', vendedor_id: 'maciel' },
  'fernanda@isapel.crm': { id: 'u-fernanda', login: 'fernanda', nome: 'Fernanda', perfil: 'vendedor', vendedor_id: 'fernanda' },
  'diretoria@isapel.crm': { id: 'u-diretoria', login: 'diretoria', nome: 'Diretoria Comercial', perfil: 'diretoria', vendedor_id: null },
  'semperfil@isapel.crm': { id: 'u-semperfil', login: 'semperfil', semPerfil: true }
};
let contadorRefresh = 0;
const resposta = (status, corpo) => ({ ok: status >= 200 && status < 300, status, json: async () => corpo, text: async () => JSON.stringify(corpo) });
global.fetch = async (url, options = {}) => {
  mockFetchCalls.push({ url, options });
  const corpo = options.body ? JSON.parse(options.body) : {};
  if (url.includes('/auth/v1/token?grant_type=password')) {
    const conta = CONTAS_TESTE[corpo.email];
    if (!conta || corpo.password !== (conta.senha || SENHA_TESTE)) return resposta(400, { error_code: 'invalid_credentials' });
    return resposta(200, { access_token: `at-${conta.id}`, refresh_token: `rt-${conta.id}`, expires_in: 3600,
      user: { id: conta.id, user_metadata: { ...(conta.meta || {}) } } });
  }
  if (url.includes('/auth/v1/user') && options.method === 'PUT') {
    const token = String((options.headers || {}).Authorization || '').replace('Bearer ', '');
    const conta = Object.values(CONTAS_TESTE).find(c => `at-${c.id}` === token);
    if (!conta) return resposta(401, { error_code: 'bad_jwt' });
    if (corpo.password === (conta.senha || SENHA_TESTE)) return resposta(422, { error_code: 'same_password' });
    conta.senha = corpo.password;
    conta.meta = { ...(conta.meta || {}), ...(corpo.data || {}) };
    return resposta(200, { id: conta.id, user_metadata: conta.meta });
  }
  if (url.includes('/auth/v1/token?grant_type=refresh_token')) {
    contadorRefresh++;
    return resposta(200, { access_token: `at-renovado-${contadorRefresh}`, refresh_token: `rt-renovado-${contadorRefresh}`, expires_in: 3600 });
  }
  if (url.includes('/auth/v1/logout')) return resposta(204, null);
  if (url.includes('/rest/v1/crm_perfis')) {
    const userId = decodeURIComponent(url.split('user_id=eq.')[1] || '');
    const conta = Object.values(CONTAS_TESTE).find(c => c.id === userId && !c.semPerfil);
    return resposta(200, conta ? [{ user_id: conta.id, login: conta.login, nome: conta.nome, perfil: conta.perfil, vendedor_id: conta.vendedor_id }] : []);
  }
  return resposta(200, []);
};

const authPath = path.resolve(__dirname, '../js/crm-auth.js');
const syncPath = path.resolve(__dirname, '../js/crm-sync.js');
const backendPath = path.resolve(__dirname, '../js/crm-backend.js');

const IsapelAuth = require(authPath);
const IsapelSync = require(syncPath);
const IsapelCRM = require(backendPath);

// Link globals for runtime integration
global.window.IsapelAuth = IsapelAuth;
global.window.IsapelSync = IsapelSync;
global.window.IsapelCRM = IsapelCRM;

// ----------------------------------------------------------------------------
// 1. ISAPEL AUTH & RBAC GATING
// ----------------------------------------------------------------------------
console.log('--- 1. IsapelAuth & Dynamic Seller RBAC ---');

(async () => {
// 1.1 Login pelo Supabase Auth (senha conferida no servidor, nunca no código)
const fonteAuth = fs.readFileSync(authPath, 'utf8');
assert(!/senhasValidas:\s*\[/.test(fonteAuth), 'Nenhuma senha fixa pode ficar no crm-auth.js');

const loginErrado = await IsapelAuth.login('maciel', 'senha-errada');
assert.strictEqual(loginErrado.ok, false, 'Senha errada deve ser recusada');
assert.strictEqual(loginErrado.erro, 'Usuário ou senha incorretos.');

const loginInexistente = await IsapelAuth.login('ninguem', SENHA_TESTE);
assert.strictEqual(loginInexistente.ok, false, 'Usuário inexistente deve ser recusado');

const loginSemPerfil = await IsapelAuth.login('semperfil', SENHA_TESTE);
assert.strictEqual(loginSemPerfil.ok, false, 'Conta sem perfil no CRM não entra');

const macielLogin = await IsapelAuth.login('maciel', SENHA_TESTE);
assert.strictEqual(macielLogin.ok, true, 'Maciel deve autenticar pelo Supabase');
assert.strictEqual(macielLogin.sessao.perfil, 'vendedor');
assert.strictEqual(macielLogin.sessao.vendedorId, 'maciel');
assert.strictEqual(macielLogin.sessao.accessToken, 'at-u-maciel');
const chamadaLogin = mockFetchCalls.find(c => c.url.includes('grant_type=password') && JSON.parse(c.options.body).email === 'maciel@isapel.crm');
assert(chamadaLogin, 'O identificador enviado deve ser usuario@isapel.crm (escondido da tela)');

const fernandaLogin = await IsapelAuth.login('Fernanda', SENHA_TESTE);
assert.strictEqual(fernandaLogin.ok, true, 'Login não diferencia maiúsculas no usuário');

const diretoriaLogin = await IsapelAuth.login('diretoria', SENHA_TESTE);
assert.strictEqual(diretoriaLogin.ok, true, 'Diretoria deve autenticar pelo Supabase');
assert.strictEqual(diretoriaLogin.sessao.perfil, 'diretoria');
assert.strictEqual(diretoriaLogin.sessao.vendedorId, null);

assert.strictEqual(await IsapelAuth.obterTokenAcesso(), 'at-u-diretoria', 'Token válido é reaproveitado');

console.log('  ✅ [PASS] Login via Supabase Auth: senha errada, conta sem perfil e perfis vendedor/diretoria');

// 1.1b Renovação automática do token perto de expirar
const sessaoSalva = JSON.parse(global.localStorage.getItem(IsapelAuth.STORAGE_KEY));
sessaoSalva.expiraEm = Date.now() + 10 * 1000;
global.localStorage.setItem(IsapelAuth.STORAGE_KEY, JSON.stringify(sessaoSalva));
const tokenRenovado = await IsapelAuth.obterTokenAcesso();
assert.strictEqual(tokenRenovado, 'at-renovado-1', 'Token perto de expirar deve ser renovado');
assert.strictEqual(IsapelAuth.obterSessao().refreshToken, 'rt-renovado-1', 'Novo refresh token deve ser guardado');
console.log('  ✅ [PASS] Token renovado automaticamente perto de expirar');

// 1.1c Sessão antiga (do login com senha no código, sem token) é descartada
const sessaoAtual = global.localStorage.getItem(IsapelAuth.STORAGE_KEY);
global.localStorage.setItem(IsapelAuth.STORAGE_KEY, JSON.stringify({ usuario: 'diretoria', perfil: 'diretoria', vendedorId: null }));
assert.strictEqual(IsapelAuth.obterSessao(), null, 'Sessão sem token do Supabase não vale');
global.localStorage.setItem(IsapelAuth.STORAGE_KEY, sessaoAtual);
assert.strictEqual(IsapelAuth.obterSessao().perfil, 'diretoria');
console.log('  ✅ [PASS] Sessão antiga ou forjada sem token é descartada');

// 1.1d Senha provisória: troca obrigatória no primeiro acesso e troca pelo próprio vendedor
const sessaoDiretoria = global.localStorage.getItem(IsapelAuth.STORAGE_KEY);
const provisorio = await IsapelAuth.login('maciel', SENHA_TESTE);
assert.strictEqual(provisorio.sessao.precisaTrocarSenha, true, 'Conta nova (sem senha_trocada) deve exigir troca');
assert.strictEqual(IsapelAuth.precisaTrocarSenha(), true);

let troca = await IsapelAuth.trocarSenha('errada', 'NovaSenha#2026', 'NovaSenha#2026');
assert.strictEqual(troca.erro, 'A senha atual está incorreta.', 'Precisa confirmar a senha atual');
troca = await IsapelAuth.trocarSenha(SENHA_TESTE, 'curta', 'curta');
assert.strictEqual(troca.ok, false, 'Senha com menos de 8 caracteres é recusada');
troca = await IsapelAuth.trocarSenha(SENHA_TESTE, 'NovaSenha#2026', 'Diferente#2026');
assert.strictEqual(troca.ok, false, 'Confirmação diferente é recusada');
troca = await IsapelAuth.trocarSenha(SENHA_TESTE, 'SENHA-REMOVIDA', 'SENHA-REMOVIDA');
assert.strictEqual(troca.ok, false, 'Nome + 123 não pode virar a senha definitiva');
troca = await IsapelAuth.trocarSenha(SENHA_TESTE, 'Maciel2026!', 'Maciel2026!');
assert.strictEqual(troca.ok, false, 'Nome + números não pode virar a senha definitiva');
troca = await IsapelAuth.trocarSenha(SENHA_TESTE, 'meuSENHA-REMOVIDA', 'meuSENHA-REMOVIDA');
assert.strictEqual(troca.ok, false, 'Senha antiga vazada não pode ser usada');

troca = await IsapelAuth.trocarSenha(SENHA_TESTE, 'Caderno-Azul-77', 'Caderno-Azul-77');
assert.strictEqual(troca.ok, true, 'Troca válida deve funcionar');
assert.strictEqual(IsapelAuth.precisaTrocarSenha(), false, 'Depois da troca não pede de novo');
const chamadaTroca = mockFetchCalls.filter(c => c.url.includes('/auth/v1/user')).pop();
assert.strictEqual(chamadaTroca.options.method, 'PUT');
assert.deepStrictEqual(JSON.parse(chamadaTroca.options.body).data, { senha_trocada: true });

assert.strictEqual((await IsapelAuth.login('maciel', SENHA_TESTE)).ok, false, 'Senha provisória deixa de funcionar');
const novoAcesso = await IsapelAuth.login('maciel', 'Caderno-Azul-77');
assert.strictEqual(novoAcesso.ok, true, 'Entra com a senha nova');
assert.strictEqual(novoAcesso.sessao.precisaTrocarSenha, false, 'Não pede troca de novo no próximo login');
CONTAS_TESTE['maciel@isapel.crm'].senha = undefined;
CONTAS_TESTE['maciel@isapel.crm'].meta = undefined;
global.localStorage.setItem(IsapelAuth.STORAGE_KEY, sessaoDiretoria);
console.log('  ✅ [PASS] Senha provisória: troca obrigatória, confere a senha atual e bloqueia nome + números');

// 1.2 RBAC: Vendedor NÃO pode cadastrar novo vendedor
const tentativaVendedor = IsapelAuth.cadastrarVendedor({
  nome: 'Intruso Não Autorizado',
  login: 'intruso',
  senhaInicial: '123456'
}, macielLogin.sessao);
assert.strictEqual(tentativaVendedor.ok, false, 'Vendedor não pode cadastrar novo consultor');
assert.strictEqual(tentativaVendedor.erro, 'Acesso restrito à Diretoria Comercial.');

console.log('  ✅ [PASS] RBAC estrito: Vendedor bloqueado de cadastrar novos consultores');

// 1.3 Validação de campos obrigatórios
const dadosInvalidos = [
  { dados: { nome: '', login: 'valido', senhaInicial: '123456' }, erroEsperado: 'Nome completo' },
  { dados: { nome: 'Mariana Souza', login: 'a', senhaInicial: '123456' }, erroEsperado: 'Identificador' },
  { dados: { nome: 'Mariana Souza', login: 'mariana_valida', senhaInicial: '123' }, erroEsperado: 'Senha inicial' }
];

dadosInvalidos.forEach(teste => {
  const res = IsapelAuth.cadastrarVendedor(teste.dados, diretoriaLogin.sessao);
  assert.strictEqual(res.ok, false);
  assert(res.erro.includes(teste.erroEsperado), `Erro esperado para ${teste.erroEsperado}`);
});
console.log('  ✅ [PASS] Validação de campos obrigatórios (nome min 3, login min 3, senha min 6)');

// 1.4 Diretoria cadastra vendedor com sucesso
const novoVendedor = {
  nome: 'Mariana Vasconcelos',
  login: 'mariana',
  senhaInicial: 'mariana2026',
  cargo: 'Consultora Comercial B2B Pleno',
  metaMensalReais: 55000,
  metaMensalFardos: 2200,
  avatarCor: '#0284C7'
};

const resCadastro = IsapelAuth.cadastrarVendedor(novoVendedor, diretoriaLogin.sessao);
assert.strictEqual(resCadastro.ok, true, 'Cadastro deve ter sucesso pela diretoria');
assert.strictEqual(resCadastro.vendedor.login, 'mariana');
assert.strictEqual(resCadastro.vendedor.avatarIniciais, 'MV');
assert.strictEqual(resCadastro.vendedor.metaMensalReais, 55000);
assert.strictEqual(resCadastro.vendedor.metaMensalFardos, 2200);

// Verifica evento disparado
const eventoCadastrado = eventLog.find(e => e.type === 'isapel:vendedor-cadastrado');
assert(eventoCadastrado, 'Evento isapel:vendedor-cadastrado deve ter sido disparado');
assert.strictEqual(eventoCadastrado.detail.login, 'mariana');

console.log('  ✅ [PASS] Diretoria cadastra vendedor com sucesso e evento DOM disparado');

// 1.5 Cadastro pela diretoria não cria login: a conta é criada no painel do Supabase
const loginMariana = await IsapelAuth.login('mariana', 'mariana2026');
assert.strictEqual(loginMariana.ok, false, 'Sem conta no Supabase, a senha inicial do cadastro não dá acesso');

// 1.6 obterVendedores retorna fundadores + dinâmicos
const todosVendedores = IsapelAuth.obterVendedores();
assert(todosVendedores.length >= 4, 'Deve conter pelo menos 4 vendedores');
assert(todosVendedores.some(v => v.login === 'maciel'));
assert(todosVendedores.some(v => v.login === 'mariana' && v.avatarIniciais === 'MV'));

console.log('  ✅ [PASS] Cadastro dinâmico aparece em obterVendedores() mas não loga sem conta no Supabase');

// ----------------------------------------------------------------------------
// 2. ISAPEL SYNC (PERSISTÊNCIA SUPABASE & FALLBACK)
// ----------------------------------------------------------------------------
console.log('\n--- 2. IsapelSync: Persistência de Vendedores e Avatares 3D ---');

  // 2.1 Salvar vendedor no Supabase
  mockFetchCalls.length = 0;
  const syncSaveRes = await IsapelSync.salvarVendedor(novoVendedor);
  assert.strictEqual(syncSaveRes.ok, true);
  assert(mockFetchCalls.length > 0, 'Fetch deve ter sido chamado para salvar vendedor');
  assert(mockFetchCalls[0].url.includes('crm_isapel_vendedores'));
  const bodyVendedor = JSON.parse(mockFetchCalls[0].options.body);
  assert.strictEqual(bodyVendedor.login, 'mariana');
  assert.strictEqual(bodyVendedor.meta_reais, 55000);

  console.log('  ✅ [PASS] IsapelSync.salvarVendedor persiste no Supabase com schema correto');

  // 2.2 Carregar vendedores da nuvem
  const carregados = await IsapelSync.carregarVendedores();
  assert(Array.isArray(carregados));
  assert(carregados.some(v => v.login === 'mariana'));
  console.log('  ✅ [PASS] IsapelSync.carregarVendedores carrega lista dinamicamente');

  // 2.3 Obter perfil de avatar padrão para fundadores
  const macielAvatar = IsapelSync.obterPerfilAvatar('maciel');
  assert.strictEqual(macielAvatar.uniforme.tipo, 'polo-sky');
  assert.strictEqual(macielAvatar.barba.tipo, 'com-bigode');

  const fernandaAvatar = IsapelSync.obterPerfilAvatar('fernanda');
  assert.strictEqual(fernandaAvatar.uniforme.tipo, 'blusa-rosa');
  assert.strictEqual(fernandaAvatar.cabelo.cor, '#D6B254');

  console.log('  ✅ [PASS] IsapelSync.obterPerfilAvatar fornece traços oficiais padrão dos fundadores');

  // 2.4 Salvar perfil de avatar customizado para o novo vendedor
  const configAvatarMariana = {
    uniforme: {
      tipo: 'camisa_social_cracha',
      corPrimaria: '#FFFFFF',
      corGola: '#FFFFFF',
      tipoInferior: 'calca_social',
      corInferior: '#0A1829',
      temCracha: true
    },
    cabelo: {
      estilo: 'longo_feminino',
      cor: '#2C1D11'
    },
    barba: {
      tipo: 'nenhum',
      cor: '#161211'
    },
    pele: {
      tom: '#E6B994'
    },
    acessorios: {
      oculos: 'oculos_retangular',
      corArmacao: '#111827',
      gravata: 'nenhum'
    }
  };

  mockFetchCalls.length = 0;
  const avatarSaveRes = await IsapelSync.salvarPerfilAvatar('mariana', configAvatarMariana);
  assert.strictEqual(avatarSaveRes.ok, true);

  // Verifica chamada Supabase
  assert(mockFetchCalls.some(c => c.url.includes('crm_isapel_perfis_avatar')));

  // Verifica evento isapel:avatar-updated
  const eventoAvatar = eventLog.find(e => e.type === 'isapel:avatar-updated');
  assert(eventoAvatar, 'Evento isapel:avatar-updated deve ser disparado');
  assert.strictEqual(eventoAvatar.detail.vendedorId, 'mariana');
  assert.strictEqual(eventoAvatar.detail.config.uniforme.tipo, 'camisa_social_cracha');

  // Recupera avatar salvo
  const avatarRecuperado = IsapelSync.obterPerfilAvatar('mariana');
  assert.strictEqual(avatarRecuperado.uniforme.tipo, 'camisa_social_cracha');
  assert.strictEqual(avatarRecuperado.acessorios.oculos, 'oculos_retangular');

  console.log('  ✅ [PASS] IsapelSync.salvarPerfilAvatar persiste e sincroniza via isapel:avatar-updated');

  // ----------------------------------------------------------------------------
  // 3. ISAPEL CRM BACKEND & ARENA INTEGRATION
  // ----------------------------------------------------------------------------
  console.log('\n--- 3. IsapelCRM Backend & Arena 3D Ranking Hydration ---');

  // Registra vendedor no backend
  IsapelCRM.registrarVendedor(novoVendedor);
  const backendMariana = IsapelCRM.obterVendedorPorId('mariana');
  assert(backendMariana, 'Mariana deve estar registrada no VENDEDORES_CONFIG');
  assert.strictEqual(backendMariana.nome, 'Mariana Vasconcelos');

  // Simula leads para Mariana
  const leadsTeste = [
    {
      id: 'lead-mariana-01',
      nome: 'Hospital Samaritano',
      vendedorId: 'mariana',
      estagio: 'fechado',
      valorProposta: 12000,
      amostraEnviada: true,
      observacoes: 'Contrato fechado com sucesso'
    },
    {
      id: 'lead-mariana-02',
      nome: 'Clínica São Lucas',
      vendedorId: 'mariana',
      estagio: 'proposta',
      valorProposta: 4500,
      observacoes: 'Proposta enviada'
    }
  ];

  const metricas = IsapelCRM.calcularMetricasArena(null, leadsTeste);
  assert(Array.isArray(metricas));
  const metricaMariana = metricas.find(m => m.vendedorId === 'mariana');
  assert(metricaMariana, 'Métricas da Arena devem incluir o novo vendedor');
  assert.strictEqual(metricaMariana.totalCadastrados, 2);
  assert.strictEqual(metricaMariana.totalFechados, 1);
  assert.strictEqual(metricaMariana.volumeTotalFaturado, 12000);
  assert(metricaMariana.pontuacaoGeral > 0, 'Pontuação XP deve ser calculada');

  console.log('  ✅ [PASS] IsapelCRM.calcularMetricasArena calcula métricas, conversão e XP para o novo vendedor');

  console.log('\n============================================================');
  console.log('🎉 TODOS OS TESTES DO MILESTONE M1 PASSARAM COM 100% DE SUCESSO!');
  console.log('============================================================\n');
})().catch(err => { console.error(err); process.exit(1); });
