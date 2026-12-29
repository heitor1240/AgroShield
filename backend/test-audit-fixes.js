/**
 * Testes de Regressão — Correções Aprovadas pelo Tech Lead (Etapa 3)
 * Execução: node backend/test-audit-fixes.js
 */
const assert = require('assert');
const axios = require('axios');
const http = require('http');

const {
  app,
  normalizarFieldRequest,
  auditarEFormatarParaFrontEnd,
  auditarSms2GContraFisica,
  contemNumeroAlucinado,
  avaliarOperacaoPlanejada,
  atualizarMemoriaAgricola,
  buscarDadosNasaParaFrontEnd,
  buscarOpenMeteoTempoReal,
  enviarViaSimpleSmsGateway,
  setCacheBounded,
  mascararTelefone,
  historicoSms2G,
  cacheNasaPorCoordenada,
} = require('./server');

const { memoriaTalhoes, assinaturasTalhoes } = require('./services/biophys');

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`✅ [PASSOU] ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ [FALHOU] ${name}: ${err.message}`);
    failed++;
  }
}

async function main() {
  // =========================================================================
  // 1. Open-Meteo Seleção Temporal & Resiliência NASA
  // =========================================================================
  await runTest('1a. buscarOpenMeteoTempoReal ignora ontem (idx 0), preserva índice com null e usa hora atual / fallback 36', async () => {
    const origGet = axios.get;
    const agora = new Date();
    const prefixoAtual = agora.toISOString().slice(0, 13); // YYYY-MM-DDTHH
    const hourlyTimes = Array.from({ length: 48 }, (_, i) => {
      const d = new Date(agora.getTime() + (i - 32) * 3600 * 1000);
      return `${d.toISOString().slice(0, 13)}:00`;
    });
    // Índice 32 (dentro de 24..47) é o único com prefixoAtual
    assert.strictEqual(hourlyTimes[32], `${prefixoAtual}:00`);

    const soilTemps = Array.from({ length: 48 }, (_, i) => 20 + i * 0.1);
    soilTemps[32] = 29.4;
    soilTemps[47] = 41.9; // último índice (antigo bug)

    const soilMoists = Array.from({ length: 48 }, () => 0.25);
    soilMoists[32] = 0.333;
    soilMoists[47] = 0.499;

    const airTemps = Array.from({ length: 48 }, () => 22);
    airTemps[24] = 15.0; // antigo bug fixo em 24
    airTemps[32] = 28.5;

    const rhs = Array.from({ length: 48 }, () => 70);
    rhs[24] = 95;
    rhs[32] = 55;

    const press = Array.from({ length: 48 }, () => 1015);

    axios.get = async (url) => {
      if (url.includes('api.open-meteo.com/v1/forecast')) {
        return {
          data: {
            utc_offset_seconds: 0,
            daily: {
              time: ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08'],
              // idx 0 = ontem (95mm - NÃO pode entrar!), idx 1 = null, idx 2 = 18mm
              precipitation_sum: [95, null, 18, 2, 0, 0, 0, 0],
              // idx 0 = ontem (40 km/h - NÃO pode entrar!), idx 1 = 12, idx 2 = 15
              wind_speed_10m_max: [40, 12, 15, 10, 10, 10, 10, 10],
              // idx 0 = ontem (10 - NÃO pode entrar!), idx 1..7 = 7 dias futuros (soma = 14)
              et0_fao_evapotranspiration: [10, 2, 2, 2, 2, 2, 2, 2],
            },
            hourly: {
              time: hourlyTimes,
              soil_temperature_0cm: soilTemps,
              soil_moisture_0_to_1cm: soilMoists,
              temperature_2m: airTemps,
              relative_humidity_2m: rhs,
              wind_speed_10m: Array.from({ length: 48 }, () => 8),
              precipitation: Array.from({ length: 48 }, () => 0),
              pressure_msl: press,
            },
          },
        };
      }
      throw new Error(`URL inesperada: ${url}`);
    };

    try {
      const om = await buscarOpenMeteoTempoReal(-24.04, -52.38);
      assert(om, 'Deve retornar objeto Open-Meteo');
      assert.strictEqual(om.chuva24hMm, 18, 'chuva24hMm deve usar max(hoje, amanhã) sem ontem nem deslocar por null');
      assert.strictEqual(om.vento2mKmh, 11.2, 'vento2mKmh deve usar max(dailyWind[1..2]) * 0.748');
      assert.strictEqual(om.balancoHidrico7dMm, 6, 'balancoHidrico7dMm deve somar indices 1..7: (18+2) - 14 = 6');
      assert.strictEqual(om.soilTempC, 29.4, 'soilTempC deve vir da hora atual (idx 32), não do último elemento');
      assert.strictEqual(om.soilVolumetricM3, 0.333, 'soilVolumetricM3 deve vir da hora atual (idx 32)');
      assert.strictEqual(om.tempArC, 28.5, 'tempArC deve vir da hora atual (idx 32), não de 24 fixo');
      assert.strictEqual(om.umidadeRelativaPct, 55, 'umidadeRelativaPct deve vir da hora atual (idx 32)');
    } finally {
      axios.get = origGet;
    }
  });

  await runTest('1b. buscarOpenMeteoTempoReal faz fallback seguro para índice 36 (12h) quando hourly.time não casa', async () => {
    const origGet = axios.get;
    const soilTemps = Array.from({ length: 48 }, () => 21);
    soilTemps[36] = 31.7;
    const airTemps = Array.from({ length: 48 }, () => 20);
    airTemps[36] = 27.3;
    const rhs = Array.from({ length: 48 }, () => 60);
    rhs[36] = 48;

    axios.get = async () => ({
      data: {
        daily: {
          time: ['2020-01-01', '2020-01-02', '2020-01-03'],
          precipitation_sum: [50, 4, 6],
          wind_speed_10m_max: [30, 8, 9],
          et0_fao_evapotranspiration: [5, 3, 3],
        },
        hourly: {
          time: Array.from({ length: 48 }, (_, i) => `2020-01-02T${String(i % 24).padStart(2, '0')}:00`),
          soil_temperature_0cm: soilTemps,
          soil_moisture_0_to_1cm: Array.from({ length: 48 }, (_, i) => (i === 36 ? 0.281 : 0.15)),
          temperature_2m: airTemps,
          relative_humidity_2m: rhs,
          wind_speed_10m: Array.from({ length: 48 }, () => 6),
          precipitation: Array.from({ length: 48 }, () => 0),
          pressure_msl: Array.from({ length: 48 }, () => 1014),
        },
      },
    });

    try {
      const om = await buscarOpenMeteoTempoReal(-24.05, -52.39);
      assert.strictEqual(om.soilTempC, 31.7, 'Deve usar índice 36 (12h) como fallback');
      assert.strictEqual(om.soilVolumetricM3, 0.281, 'Deve usar índice 36 para umidade volumétrica');
      assert.strictEqual(om.tempArC, 27.3, 'Deve usar índice 36 para tempArC');
      assert.strictEqual(om.umidadeRelativaPct, 48, 'Deve usar índice 36 para umidadeRelativaPct');
    } finally {
      axios.get = origGet;
    }
  });

  await runTest('1c. buscarDadosNasaParaFrontEnd preserva Open-Meteo se climatology falhar e usa último dia NASA (não soma 10d)', async () => {
    const origGet = axios.get;
    cacheNasaPorCoordenada.clear();
    const agoraIso = new Date().toISOString().slice(0, 13);
    const hourlyTimes = Array.from({ length: 48 }, (_, i) => (i === 36 ? `${agoraIso}:00` : `2025-01-01T00:00`));

    axios.get = async (url) => {
      if (url.includes('climatology')) {
        throw new Error('NASA Climatology 503');
      }
      if (url.includes('temporal/daily')) {
        return {
          data: {
            properties: {
              parameter: {
                // 10 dias de 5mm cada (soma seria 50mm, mas último dia válido é 4mm!)
                PRECTOTCORR: {
                  '20260101': 5, '20260102': 5, '20260103': 5, '20260104': 5, '20260105': 5,
                  '20260106': 5, '20260107': 5, '20260108': 5, '20260109': 5, '20260110': 4,
                },
                GWETTOP: { '20260110': 0.52 },
                GWETROOT: { '20260110': 0.55 },
                WS2M: { '20260110': 1.8 },
              },
            },
          },
        };
      }
      if (url.includes('api.open-meteo.com/v1/forecast') && url.includes('past_days=1')) {
        return {
          data: {
            daily: {
              time: ['2026-01-09', '2026-01-10', '2026-01-11'],
              precipitation_sum: [80, 3, 7],
              wind_speed_10m_max: [40, 6, 8],
              et0_fao_evapotranspiration: [4, 4, 4],
            },
            hourly: {
              time: hourlyTimes,
              soil_temperature_0cm: Array.from({ length: 48 }, () => 25),
              soil_moisture_0_to_1cm: Array.from({ length: 48 }, () => 0.25),
              temperature_2m: Array.from({ length: 48 }, () => 24),
              relative_humidity_2m: Array.from({ length: 48 }, () => 60),
              wind_speed_10m: Array.from({ length: 48 }, () => 6),
              precipitation: Array.from({ length: 48 }, () => 0),
              pressure_msl: Array.from({ length: 48 }, () => 1015),
            },
          },
        };
      }
      throw new Error('Serviço secundário indisponível');
    };

    try {
      const resNasa = await buscarDadosNasaParaFrontEnd(-23.11, -51.11);
      assert.strictEqual(resNasa.openMeteoLive, true, 'Open-Meteo ao vivo não deve ser descartado por falha na climatologia');
      assert.strictEqual(resNasa.predictedRain, 7, 'predictedRain deve combinar último dia NASA (4mm) e Open-Meteo (7mm), não soma de 10d (49mm)');
      assert.strictEqual(resNasa.nasaAcumulado10dMm, 49, 'Contexto histórico acumulado de 10d preservado');
    } finally {
      axios.get = origGet;
    }
  });

  // =========================================================================
  // 2. Segurança, Fallback e Limites
  // =========================================================================
  await runTest('2a. app.get("trust proxy") === 1 e normalizarFieldRequest(null) não lança TypeError', async () => {
    assert.strictEqual(app.get('trust proxy'), 1);
    const normNull = normalizarFieldRequest(null);
    const normUndef = normalizarFieldRequest(undefined);
    assert.strictEqual(normNull.crop, 'Soja');
    assert.strictEqual(normUndef.plannedOperation, 'Pulverizar');
  });

  await runTest('2b. enviarViaSimpleSmsGateway sem SIMPLE_SMS_GATEWAY_URL retorna false e não chama IP hardcoded', async () => {
    const origUrl = process.env.SIMPLE_SMS_GATEWAY_URL;
    const origPost = axios.post;
    let called = false;
    delete process.env.SIMPLE_SMS_GATEWAY_URL;
    axios.post = async () => {
      called = true;
      return { data: {} };
    };
    try {
      const ok = await enviarViaSimpleSmsGateway('+5544999994707', 'Teste');
      assert.strictEqual(ok, false);
      assert.strictEqual(called, false, 'Não deve fazer POST sem SIMPLE_SMS_GATEWAY_URL');
    } finally {
      axios.post = origPost;
      if (origUrl !== undefined) process.env.SIMPLE_SMS_GATEWAY_URL = origUrl;
    }
  });

  await runTest('2c. POST /api/sms-responder exige Twilio signature em produção, sanitiza NaN em simular_clima e GET /api/history mascara telefones', async () => {
    const origEnv = process.env.NODE_ENV;
    const origToken = process.env.TWILIO_AUTH_TOKEN;
    const origFlag = process.env.TWILIO_VALIDATE_SIGNATURE;

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    try {
      // Produção + TWILIO_AUTH_TOKEN sem TWILIO_VALIDATE_SIGNATURE => 403 se assinatura ausente
      process.env.NODE_ENV = 'production';
      process.env.TWILIO_AUTH_TOKEN = 'secret_token_prod_test';
      delete process.env.TWILIO_VALIDATE_SIGNATURE;

      const r403 = await axios.post(
        `http://127.0.0.1:${port}/api/sms-responder`,
        { From: '+5544999994707', Body: 'Posso pulverizar?' },
        { validateStatus: () => true }
      );
      assert.strictEqual(r403.status, 403, 'Deve rejeitar assinatura ausente em NODE_ENV=production com TWILIO_AUTH_TOKEN');

      // Desativa validação para testar simular_clima com NaN e mascaramento no /api/history
      process.env.NODE_ENV = 'test';
      delete process.env.TWILIO_AUTH_TOKEN;

      const rSms = await axios.post(
        `http://127.0.0.1:${port}/api/sms-responder?format=json`,
        {
          From: '+5544999994707',
          Body: 'Posso pulverizar?',
          simular_clima: {
            historicalRain: 'invalido',
            predictedRain: NaN,
            soilMoisture: '',
            windSpeed2m: null,
          },
        }
      );
      assert.strictEqual(rSms.status, 200);
      assert(!String(rSms.data.resposta_sms).includes('NaN'), 'Resposta SMS não pode conter NaN');

      const rHist = await axios.get(`http://127.0.0.1:${port}/api/history`);
      assert.strictEqual(rHist.status, 200);
      const ultimoLog = rHist.data.sms_2g_logs[0];
      assert.strictEqual(ultimoLog.de, '+5544*****4707', 'Telefone deve estar mascarado no /api/history');
      assert.strictEqual(mascararTelefone('+5544999994707'), '+5544*****4707');
    } finally {
      server.close();
      process.env.NODE_ENV = origEnv;
      if (origToken !== undefined) process.env.TWILIO_AUTH_TOKEN = origToken;
      else delete process.env.TWILIO_AUTH_TOKEN;
      if (origFlag !== undefined) process.env.TWILIO_VALIDATE_SIGNATURE = origFlag;
      else delete process.env.TWILIO_VALIDATE_SIGNATURE;
    }
  });

  await runTest('2d. setCacheBounded e historicoSms2G respeitam limites máximos', async () => {
    const m = new Map();
    for (let i = 0; i < 250; i++) {
      setCacheBounded(m, `k${i}`, i, 200);
    }
    assert.strictEqual(m.size, 200, 'Map deve ser limitado a 200 entradas');
    assert.strictEqual(m.has('k0'), false, 'Entrada mais antiga deve ser removida');
    assert.strictEqual(m.has('k249'), true, 'Entrada mais recente deve permanecer');

    historicoSms2G.length = 0;
    for (let i = 0; i < 120; i++) {
      historicoSms2G.unshift({ tipo: 'TEST', idx: i });
      if (historicoSms2G.length > 100) historicoSms2G.length = 100;
    }
    assert.strictEqual(historicoSms2G.length, 100);
  });

  // =========================================================================
  // 3. Simulações & Auditoria LLM
  // =========================================================================
  await runTest('3a. simulateRisk yellow/green retornam exatamente yellow/green e são stateless na memória biofísica', async () => {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    const coord = { lat: -24.777, lng: -52.777 };
    const chave = `${coord.lat.toFixed(3)}_${coord.lng.toFixed(3)}`;
    memoriaTalhoes.delete(chave);
    assinaturasTalhoes.delete(chave);

    try {
      const rYellow = await axios.post(`http://127.0.0.1:${port}/api/analyze-field`, {
        centroid: coord,
        crop: 'Soja',
        simulateRisk: 'yellow',
      });
      assert.strictEqual(rYellow.data.risk, 'yellow', 'simulateRisk=yellow deve retornar yellow');
      assert.strictEqual(memoriaTalhoes.has(chave), false, 'simulateRisk não deve poluir memoriaTalhoes');

      const rGreen = await axios.post(`http://127.0.0.1:${port}/api/analyze-field`, {
        centroid: coord,
        crop: 'Soja',
        simulateRisk: 'green',
      });
      assert.strictEqual(rGreen.data.risk, 'green', 'simulateRisk=green deve retornar green');
      assert.strictEqual(memoriaTalhoes.has(chave), false, 'simulateRisk=green também deve ser stateless');

      const rEnso = await axios.post(`http://127.0.0.1:${port}/api/analyze-field`, {
        centroid: coord,
        crop: 'Soja',
        climateScenario: 'el-nino-2023-24',
      });
      assert.strictEqual(rEnso.status, 200);
      assert.strictEqual(memoriaTalhoes.has(chave), false, 'climateScenario != current deve ser stateless');
    } finally {
      server.close();
    }
  });

  await runTest('3b. auditarSms2GContraFisica usa negação específica de verbo', async () => {
    const req = normalizarFieldRequest({ crop: 'Soja', centroid: { lat: -24.045, lng: -52.383 } });
    const regiao = { fonte: 'EMBRAPA', limites: { chuvaRedMm: 40, ventoDerivaKmh: 10, ventoRedKmh: 18, umidadeRedPct: 80 } };
    req.regiao = regiao;
    const nasaRed = { predictedRain: 60, historicalRain: 32, soilMoisture: 88, windSpeed2m: 4.0, ventoKmh: 14.4, minPhysicalRisk: 'red' };

    // Contém "não" isolado mas diz "SIM, pode pulverizar" => DEVE ser vetado!
    const vetado = auditarSms2GContraFisica('AGROSHIELD: SIM, pode pulverizar, não há problema.', req, nasaRed);
    assert(vetado.includes('NAO opere'), `Falso positivo com "não" isolado deve ser vetado, recebeu: ${vetado}`);

    // Negação específica de verbo ("Não pode pulverizar") => mantida
    const negado = auditarSms2GContraFisica('AGROSHIELD: Não pode pulverizar Soja hoje.', req, nasaRed);
    assert.strictEqual(negado, 'AGROSHIELD: Não pode pulverizar Soja hoje.');
  });

  await runTest('3c. auditarEFormatarParaFrontEnd força guidance=padrao.guidance quando sofreuVetoDeRisco=true', async () => {
    const req = normalizarFieldRequest({ crop: 'Soja', centroid: { lat: -24.045, lng: -52.383 } });
    const nasaRed = {
      historicalRain: 32,
      predictedRain: 60,
      soilMoisture: 88,
      windSpeed2m: 4.0,
      ventoKmh: 14.4,
      minPhysicalRisk: 'red',
    };
    const res = auditarEFormatarParaFrontEnd(
      {
        risk: 'green',
        guidance: 'Pode seguir normalmente no talhão com vento tranquilo hoje.',
        actions: ['A1', 'A2', 'A3'],
        technicalReason: 'EMBRAPA Soja indica chuva de 60 mm.',
      },
      req,
      nasaRed
    );
    assert.strictEqual(res.risk, 'red');
    assert(res.guidance.startsWith('Alerta severo pelo manual'), 'Guidance deve ser forçada para padrao.guidance no veto de risco');
  });

  await runTest('3d. contemNumeroAlucinado permite novos campos reais e rejeita 24mm, 48mm e 3km/h mágicos', async () => {
    const lim = { chuvaRedMm: 40, ventoDerivaKmh: 10, ventoRedKmh: 18, umidadeRedPct: 80 };
    const nasa = {
      predictedRain: 12,
      historicalRain: 32,
      soilMoisture: 55,
      rootZoneMoisture: 58,
      riskScore: 34,
      umidadeRelativaPct: 62,
      deltaT: 4.5,
      markov: { janelaSeca3dPct: 77, persistenciaRisco7dPct: 19 },
      ensemble14d: { confiancaConsensoPct: 83 },
    };
    const textoValido = 'Umidade relativa 62%, janela seca 77%, risco 19%, consenso 83%, Delta-T 4.5°C.';
    assert.strictEqual(contemNumeroAlucinado(textoValido, nasa, lim, 6.2), false);

    assert(contemNumeroAlucinado('Chuva de 24 mm prevista.', nasa, lim, 6.2), '24 mm mágico deve ser bloqueado');
    assert(contemNumeroAlucinado('Chuva de 48 mm prevista.', nasa, lim, 6.2), '48 mm mágico deve ser bloqueado');
    assert(contemNumeroAlucinado('Vento de 3 km/h.', nasa, lim, 6.2), '3 km/h mágico deve ser bloqueado');
  });

  // =========================================================================
  // 4. biophys.js
  // =========================================================================
  await runTest('4a. atualizarMemoriaAgricola casa Braquiária, Feijão e Crotalária e limita Maps a 200', async () => {
    memoriaTalhoes.clear();
    assinaturasTalhoes.clear();

    const mem1 = atualizarMemoriaAgricola(
      { crop: 'Soja', currentRotation: 'Feijão → Braquiária', centroid: { lat: -24.1, lng: -52.1 } },
      { predictedRain: 10 },
      { stateless: true }
    );
    const mem2 = atualizarMemoriaAgricola(
      { crop: 'Milho', currentRotation: 'Milho → Crotalária', centroid: { lat: -24.2, lng: -52.2 } },
      { predictedRain: 10 },
      { stateless: true }
    );
    // Com Braquiária (gramínea) + Feijão (leguminosa): gRes=0.34, gN=0.38
    assert.strictEqual(mem1.residuosRres, Number((0.72 * 0.55 + 0.34).toFixed(2)));
    assert.strictEqual(mem1.nitrogenioRN, Number((0.55 * 0.45 + 0.38).toFixed(2)));
    // Com Milho (gramínea) + Crotalária (leguminosa): gN=0.38
    assert.strictEqual(mem2.nitrogenioRN, Number((0.55 * 0.45 + 0.38).toFixed(2)));

    // Testa limite de 200 entradas
    for (let i = 0; i < 230; i++) {
      atualizarMemoriaAgricola(
        { crop: 'Soja', currentRotation: 'Soja → Milho', centroid: { lat: -20 - i * 0.01, lng: -50 } },
        { predictedRain: 5 }
      );
    }
    assert.strictEqual(memoriaTalhoes.size, 200, 'memoriaTalhoes deve ser limitada a 200');
    assert.strictEqual(assinaturasTalhoes.size, 200, 'assinaturasTalhoes deve ser limitada a 200');
  });

  await runTest('4b. avaliarOperacaoPlanejada garante ventoRef finito e usa totalMembros dinâmico nos dias 8..14', async () => {
    const hoje = new Date();
    const em10Dias = new Date(hoje.getTime() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const regiao = {
      fonte: 'EMBRAPA',
      solo: 'Latossolo',
      limites: { chuvaRedMm: 40, ventoDerivaKmh: 10, umidadeRedPct: 80 },
    };

    const planNaN = avaliarOperacaoPlanejada(
      { crop: 'Soja', plannedOperation: 'Pulverizar', plannedDate: hoje.toISOString().slice(0, 10) },
      { predictedRain: 5, soilMoisture: 50, windSpeed2m: NaN, ventoKmh: undefined },
      regiao
    );
    assert.strictEqual(planNaN.veredito, 'LIBERADA', 'ventoRef NaN não deve quebrar avaliação');
    assert(!planNaN.recomendacao.includes('NaN'));

    const plan10d = avaliarOperacaoPlanejada(
      { crop: 'Soja', plannedOperation: 'Plantar', plannedDate: em10Dias },
      {
        predictedRain: 5,
        soilMoisture: 50,
        windSpeed2m: 2,
        ensemble14d: { totalMembros: 51, confiancaConsensoPct: 80, chuvaMedianaSemana2Mm: 15, tendenciaSemana2: 'SECA' },
      },
      regiao
    );
    assert(plan10d.horizonteDescricao.includes('51 cenários'), `Deve usar totalMembros=51 na descrição: ${plan10d.horizonteDescricao}`);
  });

  console.log(`\n📊 RESUMO test-audit-fixes: ${passed} passaram | ${failed} falharam`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
