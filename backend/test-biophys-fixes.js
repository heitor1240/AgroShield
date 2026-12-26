const assert = require('assert');
const {
  memoriaTalhoes,
  atualizarMemoriaAgricola,
  avaliarOperacaoPlanejada,
  avaliarModeloBiofisicoProbabilistico,
} = require('./services/biophys');

const regiaoPr = {
  uf: 'PR',
  fonte: 'EMBRAPA Soja / IDR-Paraná',
  solo: 'Latossolo Vermelho argiloso',
  limites: {
    chuvaRedMm: 40,
    umidadeRedPct: 82,
    ventoDerivaKmh: 10,
    ventoRedKmh: 18,
  },
};

function isoDiasAFrente(dias) {
  const hoje = new Date();
  const baseUtc = Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate());
  return new Date(baseUtc + dias * 86400000).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// 1. Campo canônico rootZoneMoisture em avaliarModeloBiofisicoProbabilistico
// ---------------------------------------------------------------------------
const bioRootSeco = avaliarModeloBiofisicoProbabilistico(
  { crop: 'Soja', currentRotation: 'Soja → Milho Safrinha' },
  { predictedRain: 5, soilMoisture: 50, rootZoneMoisture: 10, ventoKmh: 5, soilTempC: 24 },
  regiaoPr,
  { stateless: true }
);
const bioRootSaturado = avaliarModeloBiofisicoProbabilistico(
  { crop: 'Soja', currentRotation: 'Soja → Milho Safrinha' },
  { predictedRain: 5, soilMoisture: 50, rootZoneMoisture: 99, ventoKmh: 5, soilTempC: 24 },
  regiaoPr,
  { stateless: true }
);

assert.notStrictEqual(
  bioRootSeco.estadoBiofisico.disponibilidadeHidricaPct,
  bioRootSaturado.estadoBiofisico.disponibilidadeHidricaPct,
  'Variar rootZoneMoisture (10 vs 99) deve alterar disponibilidadeHidricaPct'
);
assert.strictEqual(bioRootSeco.estadoBiofisico.disponibilidadeHidricaPct, 26);
assert.strictEqual(bioRootSaturado.estadoBiofisico.disponibilidadeHidricaPct, 79);
assert.ok(
  bioRootSeco.estadoBiofisico.infiltracaoEstimadaMmH >
    bioRootSaturado.estadoBiofisico.infiltracaoEstimadaMmH,
  'Variar rootZoneMoisture (10 vs 99) deve alterar infiltracaoEstimadaMmH'
);

// Prioridade de rootZoneMoisture sobre smapRootWetness
const bioPrioridade = avaliarModeloBiofisicoProbabilistico(
  { crop: 'Soja', currentRotation: 'Soja → Milho Safrinha' },
  { predictedRain: 5, soilMoisture: 50, rootZoneMoisture: 10, smapRootWetness: 95, ventoKmh: 5 },
  regiaoPr,
  { stateless: true }
);
assert.strictEqual(bioPrioridade.estadoBiofisico.disponibilidadeHidricaPct, 26);
console.log('✅ Fix 1 OK: rootZoneMoisture altera disponibilidadeHidricaPct e infiltracaoEstimadaMmH');

// ---------------------------------------------------------------------------
// 2a. Previsão de amanhã (diasAteAcao === 1) usa forecastPorData?.[dataAlvoStr]
// ---------------------------------------------------------------------------
const amanhaIso = isoDiasAFrente(1);
const planAmanhaTempestade = avaliarOperacaoPlanejada(
  { crop: 'Soja', plannedOperation: 'Pulverizar', plannedDate: amanhaIso },
  {
    predictedRain: 0,
    soilMoisture: 50,
    rootZoneMoisture: 50,
    ventoKmh: 4,
    forecastPorData: {
      [amanhaIso]: { chuvaMm: 45, vento2mKmh: 22 },
    },
  },
  regiaoPr
);
assert.strictEqual(planAmanhaTempestade.diasAteAcao, 1);
assert.strictEqual(
  planAmanhaTempestade.veredito,
  'NAO_RECOMENDADA',
  'Amanhã (diasAteAcao === 1) deve usar chuvaMm/vento2mKmh de forecastPorData'
);
assert.ok(
  planAmanhaTempestade.recomendacao.includes('45 mm') ||
    planAmanhaTempestade.recomendacao.includes('22 km/h'),
  'Recomendação de amanhã deve refletir os valores de forecastPorData'
);

// ---------------------------------------------------------------------------
// 2b. Semana 2 (8..14 dias) sem ensemble14d não afirma 31 cenários nem LIBERADA
// ---------------------------------------------------------------------------
const daqui10dIso = isoDiasAFrente(10);
for (const operacao of ['Pulverizar', 'Plantar', 'Adubar', 'Colher']) {
  const planSemEnsemble = avaliarOperacaoPlanejada(
    { crop: 'Soja', plannedOperation: operacao, plannedDate: daqui10dIso },
    {
      predictedRain: 0,
      soilMoisture: 50,
      rootZoneMoisture: 50,
      ventoKmh: 4,
      ensemble14d: null,
    },
    regiaoPr
  );
  assert.strictEqual(planSemEnsemble.veredito, 'ATENCAO', `${operacao} sem ensemble14d deve ser ATENCAO`);
  assert.strictEqual(planSemEnsemble.precisaoPrevisaoPct, 35);
  assert.strictEqual(
    planSemEnsemble.horizonteDescricao,
    '2ª semana (10 dias): Ensemble 14d indisponível · apenas tendência Markov'
  );
  assert.ok(!planSemEnsemble.horizonteDescricao.includes('31 cenários'));
  assert.ok(/dados insuficientes/i.test(planSemEnsemble.recomendacao));
}
console.log('✅ Fix 2 OK: diasAteAcao === 1 usa forecastPorData e 8..14d sem ensemble14d retorna ATENCAO (35%)');

// ---------------------------------------------------------------------------
// 3. Idempotência da memória agrícola em re-consultas idênticas
// ---------------------------------------------------------------------------
const talhaoIdempotente = {
  crop: 'Soja',
  currentRotation: 'Soja → Milho Safrinha',
  centroid: { lat: -24.555, lng: -52.666 },
};
const nasaConsulta = { predictedRain: 14, soilMoisture: 52, rootZoneMoisture: 54, ventoKmh: 6 };

const bio1 = avaliarModeloBiofisicoProbabilistico(talhaoIdempotente, nasaConsulta, regiaoPr);
const bio2 = avaliarModeloBiofisicoProbabilistico(talhaoIdempotente, nasaConsulta, regiaoPr);

assert.strictEqual(bio1.memoriaAgricola.ciclosRegistrados, 1);
assert.strictEqual(
  bio2.memoriaAgricola.ciclosRegistrados,
  1,
  'Re-consulta idêntica não deve incrementar ciclosRegistrados'
);
assert.strictEqual(
  bio2.memoriaAgricola.carbonoRC,
  bio1.memoriaAgricola.carbonoRC,
  'Re-consulta idêntica não deve alterar carbonoRC'
);
assert.strictEqual(
  bio2.memoriaAgricola.residuosRres,
  bio1.memoriaAgricola.residuosRres,
  'Re-consulta idêntica não deve alterar residuosRres'
);

// Novo evento / forcarNovoCiclo ou mudança de dia avança o ciclo
const bioNovoDia = avaliarModeloBiofisicoProbabilistico(
  talhaoIdempotente,
  nasaConsulta,
  regiaoPr,
  { diaIso: isoDiasAFrente(1) }
);
assert.strictEqual(bioNovoDia.memoriaAgricola.ciclosRegistrados, 2);

const bioEvento = avaliarModeloBiofisicoProbabilistico(
  talhaoIdempotente,
  nasaConsulta,
  regiaoPr,
  { registrarEvento: true }
);
assert.strictEqual(bioEvento.memoriaAgricola.ciclosRegistrados, 3);

// Chamada direta com deduplicar: true
const direto1 = atualizarMemoriaAgricola(
  { crop: 'Milho', currentRotation: 'Milho → Braquiária', centroid: { lat: -23.123, lng: -51.456 } },
  { predictedRain: 8 },
  { deduplicar: true, diaIso: '2026-12-26' }
);
const direto2 = atualizarMemoriaAgricola(
  { crop: 'Milho', currentRotation: 'Milho → Braquiária', centroid: { lat: -23.123, lng: -51.456 } },
  { predictedRain: 8 },
  { deduplicar: true, diaIso: '2026-12-26' }
);
assert.strictEqual(direto1.ciclosRegistrados, 1);
assert.strictEqual(direto2.ciclosRegistrados, 1);
assert.strictEqual(direto2.carbonoRC, direto1.carbonoRC);

memoriaTalhoes.clear();
console.log('✅ Fix 3 OK: Memória agrícola idempotente em re-consultas idênticas');
console.log('🎉 Todos os testes de test-biophys-fixes.js passaram!');
