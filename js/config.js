// ==================== CONFIG ====================
let _viradaAnoCtx = null;

function abrirModalViradaReservas(){
  const novoAno = parseInt(document.getElementById('novo-exercicio').value);
  const anoAtual = state.year;

  if(!novoAno || novoAno<=anoAtual){alert('Informe um ano de exercício válido, maior que o atual.');return;}

  // Último mês fechado do ano que está encerrando
  let ultimoMesFechado = -1;
  for(let i = 11; i >= 0; i--){
    if(state.balancetes[anoAtual]?.[i]?.fechado){ ultimoMesFechado = i; break; }
  }
  const m = ultimoMesFechado >= 0 ? ultimoMesFechado : 11;

  const reservaFuncFinal = calcReservaFuncAcum(m);
  const reservaTaxaFinal = calcReservaTaxaAcum(m);

  _viradaAnoCtx = {novoAno, anoAtual, m, reservaFuncFinal, reservaTaxaFinal};

  document.getElementById('vr-valor-func').textContent = brl(reservaFuncFinal);
  document.getElementById('vr-valor-taxa').textContent = brl(reservaTaxaFinal);
  document.querySelector('input[name="vr-func"][value="manter"]').checked = true;
  document.querySelector('input[name="vr-taxa"][value="manter"]').checked = true;

  showModal('modal-virada-reservas');
}

function confirmarViradaAno(){
  if(!_viradaAnoCtx)return;
  const {novoAno, anoAtual, m, reservaFuncFinal, reservaTaxaFinal} = _viradaAnoCtx;

  if(!confirm(`Confirma a criação do exercício ${novoAno}?\n\nO histórico de ${anoAtual} será preservado. O saldo final de ${anoAtual} será transferido como saldo inicial de Janeiro/${novoAno}.`)) return;

  const manterFunc = document.querySelector('input[name="vr-func"]:checked').value==='manter';
  const manterTaxa = document.querySelector('input[name="vr-taxa"]:checked').value==='manter';

  // ── 1. Saldo final do ano que está encerrando (dinheiro total, independe da escolha acima) ──
  const saldoFinalAno = calcSaldoAnterior(m) +
    calcTotalReceitas(m) - calcTotalDespesas(m);

  // ── 2. Cria estrutura de balancetes do novo ano ────────────
  if(!state.balancetes[novoAno]) state.balancetes[novoAno] = {};

  state.balancetes[novoAno][0] = {
    fechado: false,
    obs: '',
    saldoInicial: saldoFinalAno, // saldo inicial explícito para Janeiro (é o mesmo dinheiro, independente da escolha de reserva)
    reservaFuncInicial: manterFunc ? reservaFuncFinal : 0,
    reservaTaxaInicial: manterTaxa ? reservaTaxaFinal : 0,
    receitas: [],
    despesas: []
  };

  // Demais meses em branco
  for(let i = 1; i <= 11; i++){
    if(!state.balancetes[novoAno][i]){
      state.balancetes[novoAno][i] = { fechado: false, obs: '', receitas: [], despesas: [] };
    }
  }

  // ── 3. Atualiza feriados para o novo ano ───────────────────
  state.feriados = state.feriados.map(f => ({
    ...f, data: f.data.replace(/^\d{4}/, novoAno)
  }));

  // ── 4. Muda para o novo exercício ─────────────────────────
  state.year = novoAno;
  state.currentMonth = 0;
  document.getElementById('current-year').textContent = novoAno;
  document.getElementById('sidebar-year').textContent = novoAno;

  save();
  closeModal('modal-virada-reservas');
  closeModal('modal-config');
  renderDashboard();
  updateCondNome();

  alert(
    `✅ Exercício ${novoAno} criado!\n\n` +
    `Saldo inicial de Janeiro/${novoAno}: ${brl(saldoFinalAno)}\n` +
    `Reserva Funcionário: ${manterFunc ? `mantida em ${brl(reservaFuncFinal)}, continua acumulando` : 'zerada — valor incorporado ao saldo livre'}\n` +
    `Reserva Taxa Extra: ${manterTaxa ? `mantida em ${brl(reservaTaxaFinal)}, continua acumulando` : 'zerada — valor incorporado ao saldo livre'}`
  );

  _viradaAnoCtx = null;
}

function exportarDados(){
  const blob=new Blob([JSON.stringify(state,null,2)],{type:'application/json'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=`gestao-cond-${state.year}.json`;
  a.click();
}

function importarDados(){
  const input=document.createElement('input');
  input.type='file';input.accept='.json';
  input.onchange=e=>{
    const file=e.target.files[0];
    if(!file)return;
    const reader=new FileReader();
    reader.onload=ev=>{
      try{
        const imported=JSON.parse(ev.target.result);
        Object.assign(state,imported);
        save();
        location.reload();
      }catch(e){alert('Arquivo inválido.');}
    };
    reader.readAsText(file);
  };
  input.click();
}

// ==================== NOME DINÂMICO ====================
function updateCondNome(){
  const nome=state.gestao.nome||'Condomínio';
  const short=nome.replace(/^Condomínio\s+(Edifício\s+)?/i,'').replace(/^Condomínio\s+/i,'');
  document.getElementById('sidebar-logo').innerHTML=short+'<span>Gestão de Condomínio</span>';
  document.getElementById('sidebar-cond').textContent=short;
  document.title=(nome||'Gestão de Condomínio')+' — Gestão';
  // sync gestao form fields if panel is open
  const f=document.getElementById('gest-nome');
  if(f)f.value=nome;
}



// ==================== ESCALA DE TRABALHO (por funcionário) ====================
// escala = array de 7 posições, índice = dia da semana JS (0=Dom … 6=Sáb)
// cada dia: {folga:bool, ini:'HH:MM', fim:'HH:MM', int:minutos de intervalo}
const NOMES_DIA_ESCALA=['Domingo','Segunda-feira','Terça-feira','Quarta-feira','Quinta-feira','Sexta-feira','Sábado'];
function escalaPadrao(){
  const util={folga:false,ini:'08:00',fim:'18:15',int:60};
  return [
    {folga:true,ini:'',fim:'',int:0},
    {...util},
    {folga:true,ini:'',fim:'',int:0},
    {...util},{...util},{...util},
    {folga:false,ini:'08:00',fim:'13:00',int:0}
  ];
}
function getEscalaFunc(f){
  if(f && Array.isArray(f.escala) && f.escala.length===7) return f.escala;
  return escalaPadrao();
}
function minutosDia(d){
  if(!d||d.folga||!d.ini||!d.fim)return 0;
  const m=t=>{const p=t.split(':').map(Number);return p[0]*60+(p[1]||0);};
  return Math.max(0,m(d.fim)-m(d.ini)-(Number(d.int)||0));
}
function fmtHoras(min){
  const h=Math.floor(min/60), m=min%60;
  return m?`${h}h${String(m).padStart(2,'0')}`:`${h}h`;
}
function fmtHora(t){ // '08:00' -> 8h, '18:15' -> 18h15
  if(!t)return'';
  const [h,m]=t.split(':').map(Number);
  return m?`${h}h${String(m).padStart(2,'0')}`:`${h}h`;
}
function fmtInterv(min){
  min=Number(min)||0;
  if(!min)return'sem intervalo';
  return min%60===0?`${min/60}h de intervalo`:`${min} min de intervalo`;
}
// Texto resumido p/ cabeçalho: agrupa dias com o mesmo horário
function resumoEscala(esc){
  const abrev=['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
  const ordem=[1,2,3,4,5,6,0];
  const grupos=[];
  ordem.forEach(i=>{
    const d=esc[i]; if(d.folga)return;
    const chave=`${d.ini}|${d.fim}|${d.int}`;
    let g=grupos.find(x=>x.chave===chave);
    if(!g){g={chave,dias:[],d};grupos.push(g);}
    g.dias.push(abrev[i]);
  });
  const juntar=a=>a.length<=1?a.join(''):a.slice(0,-1).join(', ')+' e '+a[a.length-1];
  const horarios=grupos.map(g=>`${juntar(g.dias)}: ${fmtHora(g.d.ini)} às ${fmtHora(g.d.fim)} (${fmtInterv(g.d.int)})`).join(' | ');
  const folgas=ordem.filter(i=>esc[i].folga).map(i=>NOMES_DIA_ESCALA[i].replace('-feira',''));
  const total=esc.reduce((t,d)=>t+minutosDia(d),0);
  return {horarios,folgas:folgas.length?juntar(folgas):'nenhuma',total:fmtHoras(total)};
}
function renderEscalaConfig(idxSel){
  const sel=document.getElementById('conf-esc-func'); const box=document.getElementById('conf-esc-tabela');
  if(!sel||!box)return;
  const funcs=state.funcionarios||[];
  if(!funcs.length){sel.innerHTML='';box.innerHTML='<div style="color:var(--text3);font-size:13px">Cadastre um funcionário primeiro.</div>';return;}
  const cur=idxSel!==undefined&&idxSel!==''?parseInt(idxSel):(parseInt(sel.value)||0);
  sel.innerHTML=funcs.map((f,i)=>`<option value="${i}" ${i===cur?'selected':''}>${f.nome||'Funcionário '+(i+1)}</option>`).join('');
  const esc=getEscalaFunc(funcs[cur]);
  const ordem=[1,2,3,4,5,6,0];
  const inp='style="padding:5px 6px;font-size:13px"';
  const rows=ordem.map(i=>{
    const d=esc[i];
    return `<tr>
      <td style="padding:6px 4px;font-size:13px">${NOMES_DIA_ESCALA[i]}</td>
      <td style="text-align:center"><input type="checkbox" ${d.folga?'checked':''} onchange="escalaEdit(${cur},${i},'folga',this.checked)"></td>
      <td><input type="time" ${inp} value="${d.ini||''}" ${d.folga?'disabled':''} onchange="escalaEdit(${cur},${i},'ini',this.value)"></td>
      <td><input type="time" ${inp} value="${d.fim||''}" ${d.folga?'disabled':''} onchange="escalaEdit(${cur},${i},'fim',this.value)"></td>
      <td><input type="number" min="0" step="5" ${inp} style="width:70px;padding:5px 6px;font-size:13px" value="${d.folga?'':(d.int||0)}" ${d.folga?'disabled':''} onchange="escalaEdit(${cur},${i},'int',this.value)"></td>
      <td style="font-size:13px;text-align:right">${d.folga?'—':fmtHoras(minutosDia(d))}</td>
    </tr>`;}).join('');
  const total=esc.reduce((t,d)=>t+minutosDia(d),0);
  box.innerHTML=`<table style="width:100%;border-collapse:collapse">
    <thead><tr style="font-size:12px;color:var(--text3);text-align:left"><th>Dia</th><th style="text-align:center">Folga</th><th>Entrada</th><th>Saída</th><th>Intervalo (min)</th><th style="text-align:right">Horas</th></tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr><td colspan="5" style="padding-top:8px;font-weight:600;font-size:13px">Total semanal</td><td style="padding-top:8px;text-align:right;font-weight:600;font-size:13px">${fmtHoras(total)}</td></tr></tfoot>
  </table>
  <button class="btn" style="margin-top:12px;font-size:12px" onclick="escalaRestaurar(${cur})">Restaurar escala padrão (5x2, folgas terça e domingo)</button>`;
}
function escalaEdit(fi,dia,campo,valor){
  const f=state.funcionarios[fi]; if(!f)return;
  if(!Array.isArray(f.escala)||f.escala.length!==7) f.escala=escalaPadrao();
  if(campo==='folga') f.escala[dia].folga=!!valor;
  else if(campo==='int') f.escala[dia].int=Math.max(0,parseInt(valor)||0);
  else f.escala[dia][campo]=valor;
  save(); renderEscalaConfig(fi);
}
function escalaRestaurar(fi){
  if(!confirm('Restaurar a escala padrão deste funcionário?'))return;
  state.funcionarios[fi].escala=escalaPadrao();
  save(); renderEscalaConfig(fi);
}

