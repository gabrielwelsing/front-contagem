// ===== CONFIGURAÇÃO =====
const API_URL = (location.hostname === 'localhost' || location.hostname === '127.0.0.1')
    ? 'http://localhost:3001'
    : 'https://back-contagem-production.up.railway.app';
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const PRECO_PROJETADO = 0.35;
const PRECO_EXISTENTE = 0.20;
const PRECO_RURAL = 1.40;

const CATEGORIAS_DEFAULT = ["AC","EXT.RURAL","EXT.URB","MOD.URB","AFAST/REM","RL/BRT","PASTO","ESTRADA"];
const TOPOGRAFOS_DEFAULT = ["ALEX TEIXEIRA","BRUNO","CAIO","ESMENDIO","FABIANO","FREELANCER","GENIVALDO","HENRIQUE","JUNIOR","KENEDY","MAURICIO","MAURO"];

let CATEGORIAS = [...CATEGORIAS_DEFAULT];
let TOPOGRAFOS = [...TOPOGRAFOS_DEFAULT];

// ===== ESTADO =====
let pages = [];
let currentPage = 0;
let zoom = 1;
let catsSelecionadas = [];
let topoSelecionado = '';
let ambSelecionado = '';
let servSelecionado = '';
let historico = [];
let currentUser = null;

// Etapa 1 (notas): só aparece para quem tem aba na planilha de produção
let usaNotas = false;
let notas = [];
let notaAtual = null;          // nota aberta na contagem (etapa 2)
let dataEntradaEditada = false; // usuário mexeu na data de entrada à mão
let kaffaAtivo = false;         // contagem marcada como "foi para o Kaffa" (sem US)
let notaEditando = null;        // nota aberta na janela Editar

// ===== DOM =====
const $ = id => document.getElementById(id);

// ===== FEEDBACK VISUAL =====
function mostrarFeedback(msg, tipo = 'sucesso', duracao = 3000) {
    let el = document.getElementById('feedback-toast');
    if (!el) {
        el = document.createElement('div');
        el.id = 'feedback-toast';
        el.style.cssText = 'position:fixed;bottom:24px;right:24px;padding:12px 20px;border-radius:10px;font-size:13px;font-weight:700;z-index:9999;transition:opacity .3s;box-shadow:0 4px 16px rgba(0,0,0,.2)';
        document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.background = tipo === 'sucesso' ? '#16a34a' : '#dc2626';
    el.style.color = '#fff';
    el.style.opacity = '1';
    clearTimeout(el._timeout);
    el._timeout = setTimeout(() => { el.style.opacity = '0'; }, duracao);
}

// ===== INIT =====
function init() {
    $('ns-input').addEventListener('input', function() {
        this.classList.toggle('valid', this.value.length === 10);
    });

    const token = localStorage.getItem('hub_token');
    if (token) {
        try {
            const payload = JSON.parse(atob(token.split('.')[1]));
            currentUser = payload;
        } catch {}
    }

    carregarConfigsEmpresa().then(() => {
        buildCatsBar();
        buildTopoBar();
        if (currentUser && currentUser.role === 'admin_empresa') {
            $('btn-config').classList.remove('hidden');
        }
        buildAmbBar();
        buildServBar();
        carregarHistorico();
        carregarConfigNotas();
    });

    $('data-entrada-input').addEventListener('input', function() {
        dataEntradaEditada = true;
        this.classList.remove('sugerida');
    });
    $('nova-ns').addEventListener('input', function() {
        this.value = this.value.replace(/\D/g, '').slice(0, 10);
        this.classList.toggle('valid', this.value.length === 10);
    });
    $('nova-ns').addEventListener('keydown', e => { if (e.key === 'Enter') adicionarNota(); });
    $('kaffa-btn').addEventListener('click', () => setKaffa(!kaffaAtivo));
    $('ed-kaffa').addEventListener('change', atualizarCamposEdicao);
    $('ed-amb').addEventListener('change', atualizarCamposEdicao);
    $('ed-ns').addEventListener('input', function() {
        this.value = this.value.replace(/\D/g, '').slice(0, 10);
    });
    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        if (!$('janela-ocorr').classList.contains('hidden')) fecharOcorrencias();
        else if (!$('janela-editar').classList.contains('hidden')) fecharEditar();
    });
}

// ===== KAFFA =====
// Nota que foi para o Kaffa: salva sem somatório de US (pode salvar sem
// abrir arquivo nem marcar postes) e lança KAFFA na coluna OBS.
function setKaffa(on) {
    kaffaAtivo = Boolean(on);
    $('kaffa-btn').classList.toggle('on', kaffaAtivo);
    $('kaffa-btn').setAttribute('aria-pressed', String(kaffaAtivo));
    $('kaffa-btn').textContent = kaffaAtivo ? '✓ Kaffa' : 'Kaffa';
    aplicarKaffaNaTela();
}

function aplicarKaffaNaTela() {
    const naNotas = !$('tela-notas').classList.contains('hidden');
    if (naNotas) return;
    const desenhando = !$('tela-desenho').classList.contains('hidden');
    const mostrar = desenhando || kaffaAtivo;
    $('hdr-row2').classList.toggle('hidden', !mostrar);
    $('btn-salvar').classList.toggle('hidden', !mostrar);
    if (!$('btn-salvar').disabled) {
        $('btn-salvar').textContent = kaffaAtivo ? '⬇ SALVAR KAFFA' : '⬇ SALVAR (UNIFICADO)';
    }
    atualizarTotal();
}

// ===== CONFIGS POR EMPRESA =====
async function carregarConfigsEmpresa() {
    if (!currentUser || !currentUser.empresa) return;
    const empresa = encodeURIComponent(currentUser.empresa);
    const token = localStorage.getItem('hub_token');
    const headers = token ? { Authorization: 'Bearer ' + token } : {};

    try {
        const [rCat, rTop] = await Promise.all([
            fetch(`${API_URL}/api/configs/${empresa}/categorias`, { headers }),
            fetch(`${API_URL}/api/configs/${empresa}/topografos`, { headers })
        ]);
        if (rCat.ok) { const d = await rCat.json(); if (d.valores) CATEGORIAS = d.valores; }
        if (rTop.ok) { const d = await rTop.json(); if (d.valores) TOPOGRAFOS = d.valores; }
    } catch {}
}

async function salvarConfigEmpresa(tipo, valores) {
    if (!currentUser || !currentUser.empresa) return false;
    const empresa = encodeURIComponent(currentUser.empresa);
    const token = localStorage.getItem('hub_token');
    try {
        const res = await fetch(`${API_URL}/api/configs/${empresa}/${tipo}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({ valores })
        });
        return res.ok;
    } catch { return false; }
}

// ===== PAINEL DE CONFIGURAÇÃO =====
function abrirConfig() {
    $('config-cats-list').value = CATEGORIAS.join('\n');
    $('config-topos-list').value = TOPOGRAFOS.join('\n');
    $('modal-config').classList.remove('hidden');
}

function fecharConfig() {
    $('modal-config').classList.add('hidden');
}

async function salvarConfig() {
    const novasCats = $('config-cats-list').value
        .split('\n').map(v => v.trim().toUpperCase()).filter(v => v.length > 0);
    const novosTopos = $('config-topos-list').value
        .split('\n').map(v => v.trim().toUpperCase()).filter(v => v.length > 0);

    if (novasCats.length === 0) { alert('Categorias não pode ficar vazia.'); return; }
    if (novosTopos.length === 0) { alert('Topógrafos não pode ficar vazio.'); return; }

    const [okCat, okTop] = await Promise.all([
        salvarConfigEmpresa('categorias', novasCats),
        salvarConfigEmpresa('topografos', novosTopos)
    ]);

    if (okCat && okTop) {
        CATEGORIAS = novasCats;
        TOPOGRAFOS = novosTopos;
        catsSelecionadas = [];
        topoSelecionado = '';
        buildCatsBar();
        buildTopoBar();
        fecharConfig();
    } else {
        alert('Erro ao salvar configurações.');
    }
}

// ===== MENU DE CONTEXTO =====
let ctxMenu = null;

function fecharMenuContexto() {
    if (ctxMenu) { ctxMenu.remove(); ctxMenu = null; }
}

document.addEventListener('click', fecharMenuContexto);
document.addEventListener('keydown', e => { if (e.key === 'Escape') fecharMenuContexto(); });

function abrirMenuContexto(e, tipo) {
    e.preventDefault();
    if (!currentUser || currentUser.role !== 'admin_empresa') return;

    fecharMenuContexto();

    const lista = tipo === 'categorias' ? CATEGORIAS
                : tipo === 'topografos' ? TOPOGRAFOS
                : tipo === 'ambiental'  ? AMB_OPCOES
                : SERV_OPCOES;

    const menu = document.createElement('div');
    menu.className = 'ctx-menu';
    menu.style.left = e.clientX + 'px';
    menu.style.top  = e.clientY + 'px';

    const addItem = (icon, label, fn) => {
        const item = document.createElement('div');
        item.className = 'ctx-item';
        item.innerHTML = `<span class="ctx-icon">${icon}</span>${label}`;
        item.onclick = (ev) => { ev.stopPropagation(); fecharMenuContexto(); fn(); };
        menu.appendChild(item);
    };

    addItem('＋', 'Incluir', () => acaoIncluir(tipo));
    addItem('✏️', 'Editar', () => acaoEditar(tipo, lista));
    addItem('－', 'Remover', () => acaoRemover(tipo, lista));

    document.body.appendChild(menu);
    ctxMenu = menu;
}

function acaoIncluir(tipo) {
    const novo = prompt('Nome do novo item:');
    if (!novo || !novo.trim()) return;
    const val = novo.trim().toUpperCase();
    const lista = obterLista(tipo);
    if (lista.includes(val)) { alert('Item já existe.'); return; }
    lista.push(val);
    persistirESincronizar(tipo, lista);
}

function acaoEditar(tipo, lista) {
    const idx = escolherItem(lista, 'Editar qual item?');
    if (idx === null) return;
    const novo = prompt('Novo nome:', lista[idx]);
    if (!novo || !novo.trim()) return;
    const val = novo.trim().toUpperCase();
    lista[idx] = val;
    persistirESincronizar(tipo, lista);
}

function acaoRemover(tipo, lista) {
    if (lista.length <= 1) { alert('A lista não pode ficar vazia.'); return; }
    const idx = escolherItem(lista, 'Remover qual item?');
    if (idx === null) return;
    lista.splice(idx, 1);
    persistirESincronizar(tipo, lista);
}

function escolherItem(lista, titulo) {
    const opcoes = lista.map((v, i) => `${i + 1}. ${v}`).join('\n');
    const entrada = prompt(`${titulo}\n\n${opcoes}\n\nDigite o número:`);
    if (!entrada) return null;
    const idx = parseInt(entrada) - 1;
    if (isNaN(idx) || idx < 0 || idx >= lista.length) { alert('Número inválido.'); return null; }
    return idx;
}

function obterLista(tipo) {
    if (tipo === 'categorias') return CATEGORIAS;
    if (tipo === 'topografos') return TOPOGRAFOS;
    if (tipo === 'ambiental')  return AMB_OPCOES;
    return SERV_OPCOES;
}

async function persistirESincronizar(tipo, lista) {
    if (tipo === 'ambiental' || tipo === 'servidao') {
        rebuilBarPorTipo(tipo);
        return;
    }
    const ok = await salvarConfigEmpresa(tipo, lista);
    if (!ok) { alert('Erro ao salvar no servidor.'); return; }
    rebuilBarPorTipo(tipo);
}

function rebuilBarPorTipo(tipo) {
    if (tipo === 'categorias') { catsSelecionadas = []; buildCatsBar(); }
    else if (tipo === 'topografos') { topoSelecionado = ''; buildTopoBar(); }
    else if (tipo === 'ambiental') { ambSelecionado = ''; buildAmbBar(); }
    else if (tipo === 'servidao') { servSelecionado = ''; buildServBar(); }
}

// ===== BARRAS =====
let AMB_OPCOES  = ['SIM', 'NÃO'];
let SERV_OPCOES = ['SST', 'SSC', 'SSTC'];

function buildCatsBar() {
    const bar = $('cats-bar');
    bar.querySelectorAll('.bar-btn').forEach(b => b.remove());
    bar.oncontextmenu = e => abrirMenuContexto(e, 'categorias');
    CATEGORIAS.forEach(cat => {
        const btn = document.createElement('button');
        btn.className = 'bar-btn';
        btn.textContent = cat;
        btn.onclick = () => {
            if (catsSelecionadas.includes(cat)) {
                catsSelecionadas = catsSelecionadas.filter(c => c !== cat);
                btn.classList.remove('active');
            } else {
                catsSelecionadas.push(cat);
                btn.classList.add('active');
            }
        };
        bar.appendChild(btn);
    });
}

function buildTopoBar() {
    const bar = $('topo-bar');
    bar.querySelectorAll('.bar-btn').forEach(b => b.remove());
    bar.oncontextmenu = e => abrirMenuContexto(e, 'topografos');
    TOPOGRAFOS.forEach(name => {
        const btn = document.createElement('button');
        btn.className = 'bar-btn';
        btn.textContent = name;
        btn.onclick = () => {
            bar.querySelectorAll('.bar-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            topoSelecionado = name;
        };
        bar.appendChild(btn);
    });
}

function buildAmbBar() {
    const bar = $('amb-bar');
    bar.querySelectorAll('.bar-btn').forEach(b => b.remove());
    bar.oncontextmenu = e => abrirMenuContexto(e, 'ambiental');
    AMB_OPCOES.forEach(val => {
        const btn = document.createElement('button');
        btn.className = 'bar-btn';
        btn.textContent = val;
        btn.onclick = () => {
            ambSelecionado = val;
            bar.querySelectorAll('.bar-btn').forEach(b => b.classList.remove('active', 'active-green'));
            btn.classList.add(val === 'SIM' ? 'active-green' : 'active');
        };
        bar.appendChild(btn);
    });
}

function buildServBar() {
    const bar = $('serv-bar');
    bar.querySelectorAll('.bar-btn').forEach(b => b.remove());
    bar.oncontextmenu = e => abrirMenuContexto(e, 'servidao');
    SERV_OPCOES.forEach(val => {
        const btn = document.createElement('button');
        btn.className = 'bar-btn';
        btn.textContent = val;
        btn.onclick = () => {
            servSelecionado = val;
            bar.querySelectorAll('.bar-btn').forEach(b => b.classList.remove('active', 'active-amber'));
            btn.classList.add('active-amber');
        };
        bar.appendChild(btn);
    });
}

function setAmbiental(val, btn) {
    ambSelecionado = val;
    $('amb-bar').querySelectorAll('.bar-btn').forEach(b => b.classList.remove('active', 'active-green'));
    btn.classList.add(val === 'SIM' ? 'active-green' : 'active');
}

function setServidao(val, btn) {
    servSelecionado = val;
    $('serv-bar').querySelectorAll('.bar-btn').forEach(b => b.classList.remove('active', 'active-amber'));
    btn.classList.add('active-amber');
}

// ===== UPLOAD =====
async function handleUpload(e) {
    const files = Array.from(e.target.files);
    if (files.length === 0) return;

    pages = [];
    currentPage = 0;
    const datasArquivos = [];

    const isSinglePdf = files.length === 1 && files[0].type === 'application/pdf';

    if (isSinglePdf) {
        const data = await readFileAsArrayBuffer(files[0]);
        const pdf = await pdfjsLib.getDocument(new Uint8Array(data)).promise;
        datasArquivos.push(await dataDoPdf(pdf, files[0]));
        for (let i = 1; i <= pdf.numPages; i++) {
            const page = await pdf.getPage(i);
            const vp = page.getViewport({ scale: 2 });
            const canvas = document.createElement('canvas');
            canvas.width = vp.width; canvas.height = vp.height;
            await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
            pages.push({ imgData: canvas.toDataURL('image/png'), postes: [], w: vp.width, h: vp.height });
        }
    } else {
        const allImages = [];
        for (const file of files) {
            if (file.type === 'application/pdf') {
                const data = await readFileAsArrayBuffer(file);
                const pdf = await pdfjsLib.getDocument(new Uint8Array(data)).promise;
                datasArquivos.push(await dataDoPdf(pdf, file));
                for (let i = 1; i <= pdf.numPages; i++) {
                    const page = await pdf.getPage(i);
                    const vp = page.getViewport({ scale: 2 });
                    const c = document.createElement('canvas');
                    c.width = vp.width; c.height = vp.height;
                    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
                    allImages.push({ data: c.toDataURL('image/png'), w: vp.width, h: vp.height });
                }
            } else {
                const imgData = await readFileAsDataURL(file);
                const dim = await getImageDimensions(imgData);
                allImages.push({ data: imgData, w: dim.w, h: dim.h });
                datasArquivos.push(await dataDaImagem(file));
            }
        }

        try { generateUnifiedPdf(allImages); } catch(e) { console.warn('Erro ao gerar PDF unificado:', e); }

        for (const img of allImages) {
            pages.push({ imgData: img.data, postes: [], w: img.w, h: img.h });
        }
    }

    sugerirDataEntrada(datasArquivos);
    if (pages.length > 0) mostrarTelaDesenho();
}

// ===== DATA DE ENTRADA (sugerida pela data de criação do arquivo) =====
// PDF: data de criação gravada dentro do arquivo. Foto: data da captura (EXIF).
// Na falta delas, a data de modificação do arquivo. O usuário sempre confere.
async function dataDoPdf(pdf, file) {
    try {
        const meta = await pdf.getMetadata();
        const bruta = meta && meta.info && meta.info.CreationDate;
        if (bruta) {
            const d = (pdfjsLib.PDFDateString && pdfjsLib.PDFDateString.toDateObject(bruta)) || null;
            if (d && !isNaN(d.getTime())) return d;
            const m = /D:(\d{4})(\d{2})(\d{2})/.exec(bruta);
            if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
        }
    } catch {}
    return file.lastModified ? new Date(file.lastModified) : null;
}

async function dataDaImagem(file) {
    try {
        if (typeof exifr !== 'undefined') {
            const exif = await exifr.parse(file, ['DateTimeOriginal', 'CreateDate']);
            const d = exif && (exif.DateTimeOriginal || exif.CreateDate);
            if (d instanceof Date && !isNaN(d.getTime())) return d;
        }
    } catch {}
    return file.lastModified ? new Date(file.lastModified) : null;
}

function dataParaISO(d) {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function sugerirDataEntrada(datas) {
    if (!notaAtual || dataEntradaEditada) return;
    const validas = datas.filter(d => d instanceof Date && !isNaN(d.getTime()));
    if (validas.length === 0) return;
    const maisAntiga = new Date(Math.min(...validas.map(d => d.getTime())));
    const input = $('data-entrada-input');
    input.value = dataParaISO(maisAntiga);
    input.classList.add('sugerida');
    input.title = 'Sugerida pela data do arquivo. Confira antes de salvar.';
}

function generateUnifiedPdf(images) {
    const { jsPDF } = window.jspdf;
    let pdf = null;

    images.forEach((img, i) => {
        const pxToMm = 25.4 / 96;
        const pageW = img.w * pxToMm;
        const pageH = img.h * pxToMm;
        const orientation = pageW >= pageH ? 'l' : 'p';

        if (i === 0) {
            pdf = new jsPDF(orientation, 'mm', [pageW, pageH]);
        } else {
            pdf.addPage([pageW, pageH], orientation);
        }

        pdf.addImage(img.data, 'PNG', 0, 0, pageW, pageH);
    });

    if (pdf) pdf.save('Croqui_Unificado.pdf');
}

// ===== NAVIGATION =====
function mostrarTelaDesenho() {
    $('tela-upload').classList.add('hidden');
    $('tela-desenho').classList.remove('hidden');
    $('hdr-row2').classList.remove('hidden');
    $('btn-voltar').classList.remove('hidden');
    $('btn-salvar').classList.remove('hidden');
    $('btn-notas').classList.add('hidden');
    $('kaffa-group').classList.remove('hidden');

    zoomReset();
    renderCurrentPage();
    atualizarSidebar();
    atualizarTotal();
    aplicarKaffaNaTela();
}

function voltarUpload() {
    $('tela-upload').classList.remove('hidden');
    $('tela-desenho').classList.add('hidden');
    $('hdr-row2').classList.add('hidden');
    $('btn-voltar').classList.add('hidden');
    $('btn-salvar').classList.add('hidden');
    $('btn-notas').classList.toggle('hidden', !usaNotas);
    $('ns-group').classList.remove('hidden');
    $('kaffa-group').classList.remove('hidden');
    $('file-input').value = '';
    aplicarKaffaNaTela();
    carregarHistorico();
}

// ===== PAGE NAVIGATION =====
function prevPage() { if (currentPage > 0) { currentPage--; renderCurrentPage(); atualizarSidebar(); } }
function nextPage() { if (currentPage < pages.length - 1) { currentPage++; renderCurrentPage(); atualizarSidebar(); } }
function updatePageInfo() {
    $('page-info').textContent = `${currentPage + 1}/${pages.length}`;
    $('btn-prev').disabled = currentPage === 0;
    $('btn-next').disabled = currentPage >= pages.length - 1;
}

// ===== ZOOM =====
function zoomIn() { zoom = Math.min(zoom + 0.15, 3); applyZoom(); }
function zoomOut() { zoom = Math.max(zoom - 0.15, 0.3); applyZoom(); }
function zoomReset() {
    if (pages.length === 0) { zoom = 1; return; }
    const area = $('canvas-area');
    const p = pages[currentPage];
    const fitW = (area.clientWidth - 100) / p.w;
    const fitH = (area.clientHeight - 100) / p.h;
    zoom = Math.min(fitW, fitH, 1);
    applyZoom();
}
function applyZoom() {
    $('zoom-info').textContent = Math.round(zoom * 100) + '%';
    const wrapper = $('canvas-wrapper');
    wrapper.style.transform = `scale(${zoom})`;
}

// ===== RENDER PAGE =====
function renderCurrentPage() {
    if (pages.length === 0) return;
    const p = pages[currentPage];
    const img = new Image();
    img.onload = () => {
        const baseCanvas = $('canvas-base');
        const overlayCanvas = $('canvas-overlay');
        baseCanvas.width = p.w; baseCanvas.height = p.h;
        overlayCanvas.width = p.w; overlayCanvas.height = p.h;

        const ctx = baseCanvas.getContext('2d');
        ctx.drawImage(img, 0, 0, p.w, p.h);
        redesenharOverlay();
    };
    img.src = p.imgData;
    updatePageInfo();
}

function redesenharOverlay() {
    const canvas = $('canvas-overlay');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const postes = pages[currentPage]?.postes || [];
    postes.forEach((p, i) => {
        const globalIdx = getGlobalIndex(currentPage, i);
        const cor = p.tipo === 'existente' ? '#f97316' : (p.tipo === 'rural' ? '#2563eb' : '#10b981');
        const sz = 24;
        ctx.fillStyle = cor;
        ctx.fillRect(p.x - sz/2, p.y - sz/2, sz, sz);
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.strokeRect(p.x - sz/2, p.y - sz/2, sz, sz);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 11px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${globalIdx + 1}`, p.x, p.y);
    });
}

function getGlobalIndex(pageIdx, localIdx) {
    let count = 0;
    for (let i = 0; i < pageIdx; i++) count += pages[i].postes.length;
    return count + localIdx;
}

// ===== CANVAS CLICK =====
$('canvas-overlay').addEventListener('mousedown', function(e) {
    e.preventDefault();
    if (pages.length === 0) return;
    const rect = this.getBoundingClientRect();
    const x = (e.clientX - rect.left) / zoom;
    const y = (e.clientY - rect.top) / zoom;

    let tipo = 'projetado';
    if (e.button === 2) tipo = 'existente';
    else if (e.shiftKey) tipo = 'rural';

    pages[currentPage].postes.push({ x, y, tipo });
    redesenharOverlay();
    atualizarSidebar();
    atualizarTotal();
});

// ===== SIDEBAR =====
function getAllPostes() {
    let all = [];
    pages.forEach((p, pi) => p.postes.forEach((pt, li) => all.push({ ...pt, page: pi, localIdx: li })));
    return all;
}

function atualizarSidebar() {
    const postes = pages[currentPage]?.postes || [];
    const allPostes = getAllPostes();
    const list = $('sb-list');

    const nProj = allPostes.filter(p => p.tipo === 'projetado').length;
    const nExist = allPostes.filter(p => p.tipo === 'existente').length;
    const nRural = allPostes.filter(p => p.tipo === 'rural').length;
    $('sb-summary').innerHTML = `
        <span><div class="dot proj"></div>${nProj} Proj</span>
        <span><div class="dot exist"></div>${nExist} Exist</span>
        <span><div class="dot rur"></div>${nRural} Rural</span>
    `;

    if (postes.length === 0) {
        list.innerHTML = '<div class="sb-empty">Clique na imagem para adicionar</div>';
        return;
    }

    const precos = { projetado: '0,35', existente: '0,20', rural: '1,40' };
    let offset = 0;
    for (let i = 0; i < currentPage; i++) offset += pages[i].postes.length;

    list.innerHTML = postes.map((p, i) => `
        <div class="poste-item">
            <div class="poste-left">
                <div class="poste-num">${offset + i + 1}</div>
                <div>
                    <div class="poste-tipo ${p.tipo}">${p.tipo}</div>
                    <div class="poste-valor">US ${precos[p.tipo]}</div>
                </div>
            </div>
            <button class="poste-del" onclick="removerPoste(${i})">🗑</button>
        </div>
    `).join('');
}

function removerPoste(localIdx) {
    pages[currentPage].postes.splice(localIdx, 1);
    redesenharOverlay();
    atualizarSidebar();
    atualizarTotal();
}

function atualizarTotal() {
    if (kaffaAtivo) { $('total-us').textContent = 'KAFFA (sem US)'; return; }
    const allPostes = getAllPostes();
    const total = (allPostes.filter(p => p.tipo === 'projetado').length * PRECO_PROJETADO) +
                  (allPostes.filter(p => p.tipo === 'existente').length * PRECO_EXISTENTE) +
                  (allPostes.filter(p => p.tipo === 'rural').length * PRECO_RURAL) +
                  parseKmValue();
    $('total-us').textContent = `US ${fmtVal(total)}`;
}

function parseKmValue() {
    const raw = $('km-input').value.replace(',', '.').trim();
    const val = parseFloat(raw);
    return isNaN(val) ? 0 : val;
}

function fmtVal(v) { return v.toFixed(2).replace('.', ','); }

// ===== SAVE =====
async function salvarProjeto() {
    const ns = $('ns-input').value;
    const kaffa = kaffaAtivo;
    if (ns.length !== 10) { alert('NS deve ter exatamente 10 dígitos.'); return; }
    if (!kaffa && catsSelecionadas.length === 0) { alert('Selecione pelo menos uma Categoria.'); return; }
    if (!topoSelecionado) { alert('Selecione um Topógrafo.'); return; }
    if (!kaffa && !ambSelecionado) { alert('Selecione Ambiental (SIM ou NÃO).'); return; }
    if (!kaffa && getAllPostes().length === 0) { alert('Adicione pelo menos um poste.'); return; }
    const dataEntrada = $('data-entrada-input').value;
    if (notaAtual && !dataEntrada) { alert('Informe a Data de Entrada.'); return; }

    if (pages.length) baixarImagemCosturada(ns);

    const allPostes = getAllPostes().map(p => ({ x: p.x, y: p.y, tipo: p.tipo, page: p.page }));
    // Kaffa não tem somatório de US
    const total = kaffa ? 0 :
                  (allPostes.filter(p => p.tipo === 'projetado').length * PRECO_PROJETADO) +
                  (allPostes.filter(p => p.tipo === 'existente').length * PRECO_EXISTENTE) +
                  (allPostes.filter(p => p.tipo === 'rural').length * PRECO_RURAL) +
                  parseKmValue();

    const projeto = {
        ns,
        data_registro: new Date().toLocaleDateString('pt-BR'),
        postes: allPostes,
        total,
        categorias_globais: catsSelecionadas,
        topografo: topoSelecionado,
        ambiental: ambSelecionado,
        servidao: servSelecionado,
        km_valor: kaffa ? 0 : parseKmValue(),
        kaffa
    };
    const veioDeNota = Boolean(notaAtual);
    if (veioDeNota) {
        projeto.nota_id = notaAtual.id;
        projeto.data_entrada = dataEntrada;
    }

    const token = localStorage.getItem('hub_token');
    const btnSalvar = $('btn-salvar');
    const textoOriginal = btnSalvar.textContent;
    btnSalvar.disabled = true;
    btnSalvar.textContent = '⏳ Salvando...';

    try {
        const res = await fetch(`${API_URL}/api/projetos`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + token
            },
            body: JSON.stringify(projeto)
        });

        if (res.ok) {
            const data = await res.json().catch(() => ({}));
            avisarResultadoPlanilha(data.nota, kaffa ? '✅ Kaffa salvo!' : '✅ Projeto salvo com sucesso!');
        } else {
            const data = await res.json();
            const msg = data.errors ? data.errors.join(', ') : (data.error || 'Erro ao salvar');
            mostrarFeedback('❌ ' + msg, 'erro');
            btnSalvar.disabled = false;
            btnSalvar.textContent = textoOriginal;
            return;
        }
    } catch (err) {
        mostrarFeedback('❌ Backend offline. Projeto não salvo.', 'erro');
        btnSalvar.disabled = false;
        btnSalvar.textContent = textoOriginal;
        return;
    }

    btnSalvar.disabled = false;
    btnSalvar.textContent = textoOriginal;

    pages = []; currentPage = 0;
    catsSelecionadas = [];
    topoSelecionado = ''; ambSelecionado = ''; servSelecionado = '';
    $('ns-input').value = ''; $('ns-input').classList.remove('valid');
    $('km-input').value = '';
    $('cats-bar').querySelectorAll('.bar-btn').forEach(b => b.classList.remove('active'));
    $('topo-bar').querySelectorAll('.bar-btn').forEach(b => b.classList.remove('active'));
    $('amb-bar').querySelectorAll('.bar-btn').forEach(b => b.classList.remove('active', 'active-green'));
    $('serv-bar').querySelectorAll('.bar-btn').forEach(b => b.classList.remove('active', 'active-amber'));
    setKaffa(false);
    voltarUpload();
    if (veioDeNota) irParaNotas();
}

function baixarImagemCosturada(ns) {
    if (pages.length === 0) return;
    const totalH = pages.reduce((s, p) => s + p.h, 0);
    const maxW = Math.max(...pages.map(p => p.w));
    const finalCanvas = document.createElement('canvas');
    finalCanvas.width = maxW; finalCanvas.height = totalH;
    const ctx = finalCanvas.getContext('2d');

    (async () => {
        let yOffset = 0;
        for (let pi = 0; pi < pages.length; pi++) {
            await new Promise(resolve => {
                const p = pages[pi];
                const img = new Image();
                img.onload = () => {
                    ctx.drawImage(img, 0, yOffset, p.w, p.h);
                    p.postes.forEach((pt, li) => {
                        const globalIdx = getGlobalIndex(pi, li);
                        const cor = pt.tipo === 'existente' ? '#f97316' : (pt.tipo === 'rural' ? '#2563eb' : '#10b981');
                        ctx.fillStyle = cor;
                        ctx.fillRect(pt.x - 12, yOffset + pt.y - 12, 24, 24);
                        ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
                        ctx.strokeRect(pt.x - 12, yOffset + pt.y - 12, 24, 24);
                        ctx.fillStyle = '#fff';
                        ctx.font = 'bold 11px Arial';
                        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
                        ctx.fillText(`${globalIdx + 1}`, pt.x, yOffset + pt.y);
                    });
                    yOffset += p.h;
                    resolve();
                };
                img.src = p.imgData;
            });
        }
        const link = document.createElement('a');
        link.download = `Croqui_${ns}.png`;
        link.href = finalCanvas.toDataURL('image/png');
        link.click();
    })();
}

// ===== NOTAS (etapa 1) =====
function authHeaders(json) {
    const h = { Authorization: 'Bearer ' + localStorage.getItem('hub_token') };
    if (json) h['Content-Type'] = 'application/json';
    return h;
}

function esc(txt) {
    return String(txt === null || txt === undefined ? '' : txt)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function carregarConfigNotas() {
    try {
        const res = await fetch(`${API_URL}/api/notas/config`, { headers: authHeaders() });
        if (!res.ok) return;
        const cfg = await res.json();
        usaNotas = Boolean(cfg.usaNotas);
        if (!usaNotas) return;
        $('notas-sub').textContent = cfg.aba && cfg.planilhaConfigurada
            ? `Lançando na aba ${cfg.aba} da planilha de produção.`
            : 'Esta conta não lança na planilha (as notas ficam só no app).';
        irParaNotas();
    } catch {}
}

function irParaNotas() {
    sairDaNota();
    $('tela-upload').classList.add('hidden');
    $('tela-desenho').classList.add('hidden');
    $('hdr-row2').classList.add('hidden');
    $('btn-voltar').classList.add('hidden');
    $('btn-salvar').classList.add('hidden');
    $('btn-notas').classList.add('hidden');
    $('ns-group').classList.add('hidden');
    $('kaffa-group').classList.add('hidden');
    $('tela-notas').classList.remove('hidden');
    carregarNotas();
    setTimeout(() => $('nova-ns').focus(), 50);
}

function abrirContagemAvulsa() {
    sairDaNota();
    $('tela-notas').classList.add('hidden');
    voltarUpload();
}

function sairDaNota() {
    notaAtual = null;
    dataEntradaEditada = false;
    const ns = $('ns-input');
    ns.readOnly = false;
    ns.value = '';
    ns.classList.remove('valid');
    $('entrada-group').classList.add('hidden');
    const de = $('data-entrada-input');
    de.value = '';
    de.classList.remove('sugerida');
    setKaffa(false);
}

async function carregarNotas() {
    try {
        const res = await fetch(`${API_URL}/api/notas`, { headers: authHeaders() });
        if (!res.ok) throw new Error();
        const data = await res.json();
        notas = data.notas || [];
    } catch {
        mostrarFeedback('❌ Não foi possível carregar as notas.', 'erro');
    }
    renderizarNotas();
}

function montarSelectTopografos() {
    const sel = $('nova-topo');
    const atual = sel.value;
    // Pré-preenche com o topógrafo da última linha (ou o último usado)
    let padrao = atual;
    if (!padrao) {
        const ultima = notas[notas.length - 1];
        padrao = ultima ? ultima.topografo : '';
        if (!padrao) { try { padrao = localStorage.getItem('contagem_ultimo_topo') || ''; } catch {} }
    }
    const opcoes = [...TOPOGRAFOS];
    if (padrao && !opcoes.includes(padrao)) opcoes.push(padrao);
    sel.innerHTML = '<option value="">Topógrafo…</option>' +
        opcoes.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
    sel.value = padrao || '';
}

const STATUS_PLANILHA = {
    ok:           { icone: '✅', texto: 'Lançada' },
    pendente:     { icone: '⏳', texto: 'Enviando…' },
    erro:         { icone: '⚠️', texto: 'Falhou' },
    conflito:     { icone: '⚠️', texto: 'Conferir' },
    sem_planilha: { icone: '—',  texto: 'Só no app' },
};

function renderizarNotas() {
    montarSelectTopografos();
    const corpo = $('notas-corpo');
    if (notas.length === 0) {
        corpo.innerHTML = '<tr><td colspan="6" class="notas-vazia">Nenhuma nota pendente. Digite a NS abaixo para começar.</td></tr>';
        return;
    }
    const meuId = currentUser && currentUser.user_id;
    corpo.innerHTML = notas.map(n => {
        const st = STATUS_PLANILHA[n.planilha_status] || STATUS_PLANILHA.pendente;
        const us = n.us_ok && n.us !== null ? fmtVal(parseFloat(n.us)) : '';
        const reenviar = ['erro', 'conflito', 'pendente'].includes(n.planilha_status)
            ? `<button class="nota-reenviar" onclick="reenviarNota(${n.id})" title="Reenviar para a planilha">↻</button>` : '';
        // o banco devolve o id como texto e o token como número
        const dono = String(n.user_id) !== String(meuId)
            ? `<div class="nota-dono">${esc(n.aba || n.user_email)}</div>` : '';
        const linha = n.planilha_linha && n.planilha_status !== 'sem_planilha' ? ` · linha ${n.planilha_linha}` : '';
        const repetida = n.repetida
            ? `<span class="tag-repetida" title="Esta NS já apareceu antes (planilha ou app)">repetida</span>` +
              `<button class="nota-max" onclick="verOcorrencias('${esc(n.ns)}', ${n.id})" title="Ver todas as vezes que esta NS apareceu">⤢</button>`
            : '';
        const usTexto = n.us_ok && n.kaffa ? '<span class="tag-kaffa">KAFFA</span>' : (us ? 'US ' + us : '');
        const classes = [n.gedex_ok ? 'nota-concluida' : '', n.repetida ? 'nota-repetida' : ''].join(' ').trim();
        return `<tr class="${classes}">
            <td><button class="nota-ns" onclick="abrirNota(${n.id})" title="Abrir a contagem desta NS">${esc(n.ns)} ▸</button>${repetida}</td>
            <td>${esc(n.topografo)}${dono}</td>
            <td><label class="nota-check"><input type="checkbox" disabled ${n.us_ok ? 'checked' : ''}> <span>${usTexto}</span></label></td>
            <td><label class="nota-check"><input type="checkbox" ${n.gedex_ok ? 'checked' : ''} onchange="marcarGedex(${n.id}, this)"> <span>${n.gedex_ok ? 'OK' : ''}</span></label></td>
            <td class="nota-status" title="${esc(n.planilha_erro || '')}">${st.icone} ${st.texto}${linha} ${reenviar}</td>
            <td><button class="nota-editar" onclick="abrirEditar(${n.id})" title="Editar ou excluir esta NS">✏️ Editar</button></td>
        </tr>`;
    }).join('');
}

async function adicionarNota() {
    const nsEl = $('nova-ns');
    const ns = nsEl.value.trim();
    const topografo = $('nova-topo').value;
    if (!/^\d{10}$/.test(ns)) { mostrarFeedback('❌ A NS deve ter 10 dígitos.', 'erro'); nsEl.focus(); return; }
    if (!topografo) { mostrarFeedback('❌ Escolha o topógrafo.', 'erro'); $('nova-topo').focus(); return; }

    const btn = $('btn-add-nota');
    btn.disabled = true;
    try {
        const res = await fetch(`${API_URL}/api/notas`, {
            method: 'POST', headers: authHeaders(true), body: JSON.stringify({ ns, topografo })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            mostrarFeedback('❌ ' + (data.errors ? data.errors.join(' ') : (data.error || 'Erro ao criar nota.')), 'erro');
            return;
        }
        try { localStorage.setItem('contagem_ultimo_topo', topografo); } catch {}
        notas.push(data.nota);
        nsEl.value = '';
        nsEl.classList.remove('valid');
        renderizarNotas();
        $('nova-topo').value = topografo;
        avisarResultadoPlanilha(data.nota, data.nota && data.nota.repetida
            ? `⚠️ NS ${ns} já tinha aparecido antes: lançada numa linha nova, marcada em laranja.`
            : `✅ NS ${ns} adicionada.`);
    } catch {
        mostrarFeedback('❌ Backend offline. Nota não criada.', 'erro');
    } finally {
        btn.disabled = false;
        nsEl.focus();
    }
}

function avisarResultadoPlanilha(nota, msgOk) {
    if (!nota || nota.planilha_status === 'ok' || nota.planilha_status === 'sem_planilha') {
        mostrarFeedback(msgOk + (nota && nota.planilha_status === 'ok' && nota.planilha_linha ? ` Planilha: linha ${nota.planilha_linha}.` : ''), 'sucesso');
    } else {
        mostrarFeedback('⚠️ Salvo no app, mas a planilha não foi atualizada: ' + (nota.planilha_erro || 'tente reenviar.'), 'erro', 8000);
    }
}

function atualizarNotaNaLista(nota) {
    if (!nota) return;
    const i = notas.findIndex(n => n.id === nota.id);
    if (i >= 0) notas[i] = nota;
    renderizarNotas();
}

async function marcarGedex(id, checkbox) {
    const ok = checkbox.checked;
    checkbox.disabled = true;
    try {
        const res = await fetch(`${API_URL}/api/notas/${id}/gedex`, {
            method: 'PATCH', headers: authHeaders(true), body: JSON.stringify({ ok })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Erro ao marcar Gedex.');
        atualizarNotaNaLista(data.nota);
        if (data.nota && data.nota.planilha_status !== 'ok' && data.nota.planilha_status !== 'sem_planilha') {
            avisarResultadoPlanilha(data.nota, '');
        }
    } catch (err) {
        checkbox.checked = !ok;
        checkbox.disabled = false;
        mostrarFeedback('❌ ' + err.message, 'erro');
    }
}

async function reenviarNota(id) {
    try {
        const res = await fetch(`${API_URL}/api/notas/${id}/sincronizar`, { method: 'POST', headers: authHeaders() });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Erro ao reenviar.');
        atualizarNotaNaLista(data.nota);
        avisarResultadoPlanilha(data.nota, '✅ Planilha atualizada.');
    } catch (err) {
        mostrarFeedback('❌ ' + err.message, 'erro');
    }
}

// ===== EDITAR / EXCLUIR NS =====
function separarAmbiental(texto) {
    const t = String(texto || '').trim().toUpperCase();
    if (!t) return { amb: '', serv: '' };
    if (t === 'NÃO' || t === 'NAO') return { amb: 'NÃO', serv: '' };
    if (t.startsWith('VA-')) return { amb: 'SIM', serv: t.slice(3) };
    return { amb: 'SIM', serv: '' };
}

function abrirEditar(id) {
    const nota = notas.find(n => n.id === id);
    if (!nota) return;
    notaEditando = nota;
    $('editar-titulo').textContent = `Editar NS ${nota.ns}`;
    $('ed-ns').value = nota.ns;

    const sel = $('ed-topo');
    const opcoes = [...TOPOGRAFOS];
    if (nota.topografo && !opcoes.includes(nota.topografo)) opcoes.push(nota.topografo);
    sel.innerHTML = opcoes.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
    sel.value = nota.topografo;

    // Campos da contagem só aparecem depois que ela foi salva
    $('ed-contagem').classList.toggle('hidden', !nota.us_ok);
    if (nota.us_ok) {
        $('ed-entrada').value = nota.data_entrada ? String(nota.data_entrada).slice(0, 10) : '';
        $('ed-kaffa').checked = Boolean(nota.kaffa);
        $('ed-us').value = nota.us !== null && nota.us !== undefined ? fmtVal(parseFloat(nota.us)) : '';
        const { amb, serv } = separarAmbiental(nota.ambiental_servidao);
        $('ed-amb').value = amb;
        $('ed-serv').value = serv;
    }
    atualizarCamposEdicao();
    cancelarExclusao();
    $('ed-btn-salvar').disabled = false;
    $('janela-editar').classList.remove('hidden');
    setTimeout(() => $('ed-ns').focus(), 50);
}

function atualizarCamposEdicao() {
    const kaffa = $('ed-kaffa').checked;
    $('ed-kaffa-toggle').classList.toggle('on', kaffa);
    $('ed-us').disabled = kaffa;
    if (kaffa) $('ed-us').value = '';
    const semAmb = $('ed-amb').value !== 'SIM';
    $('ed-serv').disabled = semAmb;
    if (semAmb) $('ed-serv').value = '';
}

function fecharEditar() {
    $('janela-editar').classList.add('hidden');
    notaEditando = null;
}

async function salvarEdicao() {
    const nota = notaEditando;
    if (!nota) return;
    const corpo = { ns: $('ed-ns').value.trim(), topografo: $('ed-topo').value };
    if (!/^\d{10}$/.test(corpo.ns)) { mostrarFeedback('❌ A NS deve ter 10 dígitos.', 'erro'); return; }
    if (nota.us_ok) {
        corpo.kaffa = $('ed-kaffa').checked;
        corpo.data_entrada = $('ed-entrada').value;
        corpo.ambiental = $('ed-amb').value;
        corpo.servidao = $('ed-serv').value;
        if (!corpo.data_entrada) { mostrarFeedback('❌ Informe a data de entrada.', 'erro'); return; }
        if (!corpo.kaffa) {
            if (!corpo.ambiental) { mostrarFeedback('❌ Escolha o ambiental (SIM ou NÃO).', 'erro'); return; }
            if ($('ed-us').value.trim() === '') { mostrarFeedback('❌ Informe a US.', 'erro'); return; }
            corpo.us = $('ed-us').value.trim();
        }
    }
    const btn = $('ed-btn-salvar');
    btn.disabled = true;
    try {
        const res = await fetch(`${API_URL}/api/notas/${nota.id}`, {
            method: 'PATCH', headers: authHeaders(true), body: JSON.stringify(corpo)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.errors ? data.errors.join(' ') : (data.error || 'Erro ao salvar.'));
        fecharEditar();
        atualizarNotaNaLista(data.nota);
        carregarHistorico();
        avisarResultadoPlanilha(data.nota, `✅ NS ${data.nota.ns} atualizada.`);
    } catch (err) {
        mostrarFeedback('❌ ' + err.message, 'erro', 6000);
    } finally {
        btn.disabled = false;
    }
}

function recontarNota() {
    const nota = notaEditando;
    if (!nota) return;
    fecharEditar();
    abrirNota(nota.id);
}

function pedirExclusao() {
    const nota = notaEditando;
    if (!nota) return;
    $('ed-confirmar-texto').innerHTML =
        `Excluir a NS <b>${esc(nota.ns)}</b>? Ela sai da lista e as células que o app preencheu na planilha ` +
        `são apagadas${nota.planilha_linha ? ` (linha ${nota.planilha_linha})` : ''}. ` +
        `Se a linha tiver algo digitado à mão (ORDEM, REQC…), ela não é mexida.`;
    $('ed-hist-label').classList.toggle('hidden', !nota.us_ok);
    $('ed-apagar-hist').checked = true;
    $('ed-confirmar').classList.remove('hidden');
    $('ed-btn-confirmar').focus();
}

function cancelarExclusao() {
    $('ed-confirmar').classList.add('hidden');
}

async function confirmarExclusao() {
    const nota = notaEditando;
    if (!nota) return;
    const historico = nota.us_ok && $('ed-apagar-hist').checked ? '?historico=1' : '';
    const btn = $('ed-btn-confirmar');
    btn.disabled = true;
    try {
        const res = await fetch(`${API_URL}/api/notas/${nota.id}${historico}`, { method: 'DELETE', headers: authHeaders() });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Erro ao excluir.');
        fecharEditar();
        notas = notas.filter(n => n.id !== nota.id);
        renderizarNotas();
        if (historico) carregarHistorico();
        if (data.avisoPlanilha || data.erroPlanilha) {
            mostrarFeedback('⚠️ NS excluída do app. ' + (data.avisoPlanilha || ('A planilha não foi alterada: ' + data.erroPlanilha)), 'erro', 9000);
        } else {
            mostrarFeedback(data.limpouPlanilha ? '✅ NS excluída (e retirada da planilha).' : '✅ NS excluída.', 'sucesso');
        }
    } catch (err) {
        mostrarFeedback('❌ ' + err.message, 'erro');
    } finally {
        btn.disabled = false;
    }
}

// ===== VEZES QUE A NS APARECEU =====
async function verOcorrencias(ns, notaId) {
    $('ocorr-titulo').textContent = `NS ${ns} — todas as vezes que apareceu`;
    $('ocorr-corpo').innerHTML = '<div class="ocorr-vazio">Buscando na planilha e no app…</div>';
    $('janela-ocorr').classList.remove('hidden');
    try {
        const res = await fetch(`${API_URL}/api/notas/ocorrencias?ns=${encodeURIComponent(ns)}`, { headers: authHeaders() });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Erro ao buscar.');
        const esta = notas.find(n => n.id === notaId);
        $('ocorr-corpo').innerHTML = montarOcorrencias(data, esta);
    } catch (err) {
        $('ocorr-corpo').innerHTML = `<div class="ocorr-vazio">❌ ${esc(err.message)}</div>`;
    }
}

function fecharOcorrencias() {
    $('janela-ocorr').classList.add('hidden');
}

function dataBR(iso) {
    if (!iso) return '';
    const s = String(iso);
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) { const [a, m, d] = s.slice(0, 10).split('-'); return `${d}/${m}/${a}`; }
    return s;
}

function montarOcorrencias(data, esta) {
    const tabela = (cab, linhas) => linhas.length
        ? `<div class="ocorr-wrap"><table class="ocorr-tab"><thead><tr>${cab.map(c => `<th>${c}</th>`).join('')}</tr></thead>` +
          `<tbody>${linhas.join('')}</tbody></table></div>`
        : '<div class="ocorr-vazio">Nenhuma.</div>';

    const plan = (data.planilha || []).map(o => {
        const ehEsta = esta && o.aba === esta.aba && o.linha === esta.planilha_linha;
        return `<tr class="${ehEsta ? 'esta' : ''}"><td>${esc(o.aba)}</td><td>${o.linha}${ehEsta ? ' (esta)' : ''}</td>` +
            `<td>${esc(o.topografo)}</td><td>${esc(o.data_entrada)}</td><td>${esc(o.us)}</td><td>${esc(o.ambiental)}</td>` +
            `<td>${esc(o.ordem)}</td><td>${esc(o.reqc)}</td><td>${esc(o.data_fechamento)}</td><td>${esc(o.obs)}</td><td>${esc(o.gedex)}</td></tr>`;
    });
    const app = (data.notas || []).map(n => {
        const ehEsta = esta && n.id === esta.id;
        const us = n.kaffa ? 'KAFFA' : (n.us !== null && n.us !== undefined ? fmtVal(parseFloat(n.us)) : '');
        return `<tr class="${ehEsta ? 'esta' : ''}"><td>${dataBR(n.criado_em)}${ehEsta ? ' (esta)' : ''}</td><td>${esc(n.aba || n.user_email || '')}</td>` +
            `<td>${esc(n.topografo)}</td><td>${dataBR(n.data_entrada)}</td><td>${us}</td><td>${esc(n.ambiental_servidao || '')}</td>` +
            `<td>${n.gedex_ok ? 'OK' : ''}</td><td>${n.planilha_linha || ''}</td></tr>`;
    });
    const hist = (data.historico || []).map(p => {
        const amb = p.ambiental === 'SIM' ? (p.servidao ? 'VA-' + p.servidao : 'VA') : (p.ambiental || '');
        const us = p.kaffa ? 'KAFFA' : fmtVal(parseFloat(p.total) || 0);
        return `<tr><td>${esc(p.data_registro)}</td><td>${esc(p.topografo)}</td><td>${us}</td><td>${esc(amb)}</td></tr>`;
    });

    return `<div class="ocorr-secao"><h4>Na planilha (${plan.length})</h4>` +
        tabela(['Aba', 'Linha', 'Topógrafo', 'Entrada', 'US', 'Amb/Serv', 'Ordem', 'REQC', 'Fechamento', 'Obs', 'Gedex'], plan) + '</div>' +
        `<div class="ocorr-secao"><h4>Notas no app (${app.length})</h4>` +
        tabela(['Criada', 'Aba', 'Topógrafo', 'Entrada', 'US', 'Amb/Serv', 'Gedex', 'Linha'], app) + '</div>' +
        `<div class="ocorr-secao"><h4>Contagens no histórico (${hist.length})</h4>` +
        tabela(['Data', 'Topógrafo', 'US', 'Amb/Serv'], hist) + '</div>';
}

function abrirNota(id) {
    const nota = notas.find(n => n.id === id);
    if (!nota) return;
    sairDaNota();
    notaAtual = nota;

    const ns = $('ns-input');
    ns.value = nota.ns;
    ns.readOnly = true;
    ns.classList.add('valid');

    topoSelecionado = nota.topografo;
    $('topo-bar').querySelectorAll('.bar-btn').forEach(b => b.classList.toggle('active', b.textContent === nota.topografo));

    $('entrada-group').classList.remove('hidden');
    if (nota.data_entrada) {
        $('data-entrada-input').value = String(nota.data_entrada).slice(0, 10);
        dataEntradaEditada = true; // reabrindo: mantém a data já informada
    }

    $('tela-notas').classList.add('hidden');
    voltarUpload();
    setKaffa(Boolean(nota.kaffa)); // recontagem de uma nota que era Kaffa
}

// ===== HISTÓRICO =====
async function carregarHistorico() {
    try {
        let url = `${API_URL}/api/projetos`;
        const de = $('filtro-de').value;
        const ate = $('filtro-ate').value;
        const params = [];
        if (de) params.push(`de=${formatDateBR(de)}`);
        if (ate) params.push(`ate=${formatDateBR(ate)}`);
        if (params.length > 0) url += '?' + params.join('&');

        const token = localStorage.getItem('hub_token');
        const res = await fetch(url, {
            headers: { Authorization: 'Bearer ' + token }
        });
        if (res.ok) {
            const data = await res.json();
            historico = data.projetos || [];
        } else { historico = []; }
    } catch (err) { console.warn('⚠️ Backend offline.'); historico = []; }
    renderizarHistorico();
}

function formatDateBR(isoDate) {
    const [y, m, d] = isoDate.split('-');
    return `${d}/${m}/${y}`;
}

function filtroHoje() {
    const today = new Date().toISOString().split('T')[0];
    $('filtro-de').value = today;
    $('filtro-ate').value = today;
    carregarHistorico();
}

function filtroLimpar() {
    $('filtro-de').value = '';
    $('filtro-ate').value = '';
    carregarHistorico();
}

function renderizarHistorico() {
    const list = $('hist-list');
    if (historico.length === 0) {
        list.innerHTML = '<div class="hist-empty">Nenhum projeto salvo</div>';
        return;
    }

    list.innerHTML = historico.map(proj => {
        const cats = (proj.categorias_globais || []).map(c => `<span class="hist-tag cat">${c}</span>`).join('');
        const topoTag = proj.topografo ? `<span class="hist-tag top">${proj.topografo}</span>` : '';
        const ambTag = proj.ambiental === 'SIM' ? '<span class="hist-tag amb">AMB ✓</span>' : '';
        const servTag = proj.servidao ? `<span class="hist-tag ser">${proj.servidao}</span>` : '';
        const kmTag = parseFloat(proj.km_valor) > 0 ? `<span class="hist-tag km">KM ${fmtVal(parseFloat(proj.km_valor))}</span>` : '';
        const kaffaTag = proj.kaffa ? '<span class="hist-tag kaffa">KAFFA</span>' : '';
        const postesArr = proj.postes || [];
        const total = parseFloat(proj.total) || 0;

        return `<div class="hist-item">
            <div>
                <div class="hist-ns">NS: ${proj.ns}</div>
                <div class="hist-meta">${postesArr.length} ITENS • ${proj.data_registro}</div>
                <div class="hist-tags">${kaffaTag}${cats}${topoTag}${ambTag}${servTag}${kmTag}</div>
            </div>
            <div style="text-align:right">
                <div class="hist-total">${proj.kaffa ? 'KAFFA' : 'US ' + fmtVal(total)}</div>
            </div>
            <button class="hist-del" onclick="apagarProjeto(${proj.id})">🗑</button>
        </div>`;
    }).join('');
}

async function apagarProjeto(id) {
    const token = localStorage.getItem('hub_token');
    try {
        const res = await fetch(`${API_URL}/api/projetos/${id}`, {
            method: 'DELETE',
            headers: { Authorization: 'Bearer ' + token }
        });
        if (res.ok) mostrarFeedback('✅ Projeto removido.', 'sucesso');
        else mostrarFeedback('❌ Erro ao remover projeto.', 'erro');
    } catch {
        mostrarFeedback('❌ Backend offline.', 'erro');
    }
    carregarHistorico();
}

// ===== EXPORT EXCEL =====
function exportarExcel() {
    if (typeof XLSX === 'undefined') { alert('Carregando módulo Excel...'); return; }
    if (historico.length === 0) { alert('Nenhum projeto para exportar.'); return; }

    const dados = historico.map(h => ({
        "NS": h.ns,
        "Data": h.data_registro,
        "Topógrafo": h.topografo || '',
        "Ambiental": h.ambiental || 'NÃO',
        "Servidão": h.servidao || '',
        "Itens": (h.postes || []).length,
        "KM (US)": fmtVal(parseFloat(h.km_valor) || 0),
        "Total (US)": fmtVal(parseFloat(h.total) || 0),
        "Kaffa": h.kaffa ? 'SIM' : '',
        "Categorias": (h.categorias_globais || []).join(', ') || 'Nenhuma'
    }));

    const ws = XLSX.utils.json_to_sheet(dados);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Relatório");
    XLSX.writeFile(wb, "Levantamento_ProEng.xlsx");
}

// ===== RELATÓRIO 7 DIAS =====
async function gerarRelatorio7Dias() {
    let allProjects = [];
    try {
        const token = localStorage.getItem('hub_token');
        const res = await fetch(`${API_URL}/api/projetos`, {
            headers: { Authorization: 'Bearer ' + token }
        });
        if (res.ok) { const d = await res.json(); allProjects = d.projetos || []; }
    } catch { alert('Backend offline.'); return; }

    const today = new Date();
    const days = [];
    for (let i = 6; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        days.push(d.toLocaleDateString('pt-BR'));
    }

    const data = {};
    TOPOGRAFOS.forEach(t => {
        data[t] = {};
        days.forEach(d => data[t][d] = 0);
    });

    allProjects.forEach(p => {
        const topo = p.topografo || '';
        const dateStr = p.data_registro;
        if (topo && data[topo] && days.includes(dateStr)) {
            data[topo][dateStr] += 1;
        }
    });

    let html = `<table><caption>Relatório 7 Dias — ${days[0]} a ${days[6]}</caption><tr><th>Topógrafo</th>`;
    days.forEach(d => html += `<th>${d}</th>`);
    html += '<th>TOTAL</th></tr>';

    TOPOGRAFOS.forEach(t => {
        html += `<tr><td style="text-align:left;font-weight:700">${t}</td>`;
        let rowTotal = 0;
        days.forEach(d => {
            const v = data[t][d];
            rowTotal += v;
            html += `<td>${v || ''}</td>`;
        });
        html += `<td class="total-cell">${rowTotal}</td></tr>`;
    });

    html += '<tr><td class="total-cell">TOTAL</td>';
    let grandTotal = 0;
    days.forEach(d => {
        let colTotal = 0;
        TOPOGRAFOS.forEach(t => colTotal += data[t][d]);
        grandTotal += colTotal;
        html += `<td class="total-cell">${colTotal || ''}</td>`;
    });
    html += `<td class="total-cell" style="background:#1e293b;color:#fff">${grandTotal}</td></tr></table>`;

    const semanasFechadas = getUltimas4SemanasFechadas(today).reverse();

    const totaisSemanais = semanasFechadas.map(semana => {
        const totalSemana = allProjects.filter(proj => {
            const dataProjeto = parseDateBRToDate(proj.data_registro);

            return dataProjeto &&
                   dataProjeto >= semana.inicio &&
                   dataProjeto <= semana.fim;
        }).length;

        return {
            rotulo: `Semana (${formatDateShortDot(semana.fim)})`,
            total: totalSemana
        };
    });

    html += `
        <table style="margin-top:12px;">
            <caption>Totais das Últimas 8 Semanas (Seg a Sex)</caption>
            <tr>
                ${totaisSemanais.map(s => `<th>${s.rotulo}</th>`).join('')}
            </tr>
            <tr>
                ${totaisSemanais.map(s => `<td class="total-cell" style="font-size:14px">${s.total}</td>`).join('')}
            </tr>
        </table>
    `;

    $('rel7-container').innerHTML = html;

    setTimeout(async () => {
        try {
            const canvas = await html2canvas($('rel7-container'), {
                scale: 2,
                backgroundColor: '#ffffff'
            });

            const link = document.createElement('a');
            link.download = 'Relatorio_7Dias.png';
            link.href = canvas.toDataURL('image/png');
            link.click();

        } catch (err) {
            alert('Erro ao gerar relatório.');
            console.error(err);
        }
    }, 300);
}

function parseDateBRToDate(dateStr) {
    if (!dateStr || typeof dateStr !== 'string') return null;

    const [dia, mes, ano] = dateStr.split('/').map(Number);

    if (!dia || !mes || !ano) return null;

    const data = new Date(
        ano,
        mes - 1,
        dia
    );

    data.setHours(0, 0, 0, 0);

    return isNaN(data.getTime()) ? null : data;
}

function formatDateShortDot(date) {
    const dia = String(date.getDate()).padStart(2, '0');
    const mes = String(date.getMonth() + 1).padStart(2, '0');

    return `${dia}.${mes}`;
}

function getLastClosedFriday(baseDate = new Date()) {
    const data = new Date(baseDate);

    data.setHours(0, 0, 0, 0);

    const diaSemana = data.getDay();

    let diasParaVoltar;

    if (diaSemana === 6) {
        diasParaVoltar = 1;
    } else if (diaSemana === 0) {
        diasParaVoltar = 2;
    } else {
        diasParaVoltar = diaSemana + 2;
    }

    data.setDate(
        data.getDate() - diasParaVoltar
    );

    return data;
}

function getUltimas4SemanasFechadas(baseDate = new Date()) {
    const ultimaSexta = getLastClosedFriday(baseDate);

    const semanas = [];

    for (let i = 0; i < 8; i++) {

        const fim = new Date(ultimaSexta);

        fim.setDate(
            ultimaSexta.getDate() - (i * 7)
        );

        fim.setHours(0, 0, 0, 0);

        const inicio = new Date(fim);

        inicio.setDate(
            fim.getDate() - 4
        );

        inicio.setHours(0, 0, 0, 0);

        semanas.push({
            inicio,
            fim
        });
    }

    return semanas;
}

// ===== UTILS =====
function readFileAsArrayBuffer(file) {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = reject;
        r.readAsArrayBuffer(file);
    });
}

function readFileAsDataURL(file) {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = reject;
        r.readAsDataURL(file);
    });
}

function getImageDimensions(dataUrl) {
    return new Promise(resolve => {
        const img = new Image();
        img.onload = () => resolve({
            w: img.naturalWidth,
            h: img.naturalHeight
        });
        img.src = dataUrl;
    });
}

// ===== START =====
init();
