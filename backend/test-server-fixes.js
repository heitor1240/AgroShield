const assert = require('assert');
const axios = require('axios');
const {
  app,
  normalizarFieldRequest,
  gerarAnaliseComClaude,
  avaliarCertezaAlertaSms,
  calcularJanelaHorariaHoje,
  buscarDadosNasaParaFrontEnd,
  cacheNasaPorCoordenada,
  cacheDiagnosticoIa,
  CACHE_NASA_TTL_MS,
  CACHE_IA_TTL_MS,
} = require('./server');

function buildHourlyFixture(overrides = {}) {
  const time = [];
  const wind_speed_10m = [];
  const precipitation = [];
  for (let i = 0; i < 48; i++) {
    const day = i < 24 ? '2026-12-25' : '2026-12-26';
    const hh = String(i % 24).padStart(2, '0');
    time.push(`${day}T${hh}:00`);
    wind_speed_10m.push(30); // 30 * 0.748 = 22.4 km/h (unsafe by default)
    precipitation.push(2.0); // >= 0.3 mm (unsafe by default)
  }
  for (const [idxStr, vals] of Object.entries(overrides)) {
    const idx = Number(idxStr);
    if ('wind' in vals) wind_speed_10m[idx] = vals.wind;
    if ('prec' in vals) precipitation[idx] = vals.prec;
  }
  return { time, wind_speed_10m, precipitation };
}

async function runTests() {
  let passed = 0;
  function ok(name) {
    passed++;
    console.log(`✅ [PASSOU] ${name}`);
  }

  // --------------------------------------------------------------------------
  // 1. janelaHorariaHoje contígua + null/undefined não tratado como 0
  // --------------------------------------------------------------------------
  {
    // 08h (idx 32), 09h (idx 33), e isolada 17h (idx 41) seguras;
    // 12h (idx 36) com vento baixo mas precipitação null; 13h (idx 37) com precipitação undefined;
    // 14h (idx 38) com precipitação 0.3 (limite não seguro).
    const hourly = buildHourlyFixture({
      32: { wind: 8, prec: 0.0 },
      33: { wind: 10, prec: 0.2 },
      36: { wind: 5, prec: null },
      37: { wind: 5, prec: undefined },
      38: { wind: 5, prec: 0.3 },
      41: { wind: 9, prec: 0.1 },
    });

    const janela = calcularJanelaHorariaHoje(hourly);
    assert.ok(janela, 'janelaHorariaHoje não deve ser null');
    assert.strictEqual(janela.melhorJanela, '08h–09h, 17h');
    assert.strictEqual(janela.horasSeguras, 3);
    assert.ok(janela.resumo.includes('08h–09h, 17h'), `Resumo inesperado: ${janela.resumo}`);
    ok('1a. calcularJanelaHorariaHoje agrupa intervalos contíguos e ignora chuva null/undefined/>=0.3');

    const semJanela = calcularJanelaHorariaHoje(buildHourlyFixture());
    assert.strictEqual(semJanela.melhorJanela, 'Sem janela hoje');
    assert.strictEqual(semJanela.horasSeguras, 0);
    ok('1b. calcularJanelaHorariaHoje retorna "Sem janela hoje" quando não há horas seguras');
  }

  // --------------------------------------------------------------------------
  // 1c & 2a. Propagação de janelaHorariaHoje em resultadoNasa + TTL do cacheNasaPorCoordenada
  // --------------------------------------------------------------------------
  {
    const origGet = axios.get;
    let openMeteoCalls = 0;
    const hourlyFixture = buildHourlyFixture({
      32: { wind: 8, prec: 0 },
      33: { wind: 8, prec: 0 },
      41: { wind: 8, prec: 0 },
    });

    axios.get = async (url) => {
      if (url.includes('power.larc.nasa.gov/api/temporal/climatology')) {
        return { data: { properties: { parameter: { PRECTOTCORR: { 12: 5 } } } } };
      }
      if (url.includes('power.larc.nasa.gov/api/temporal/daily')) {
        return {
          data: {
            properties: {
              parameter: {
                PRECTOTCORR: { '20261224': 2, '20261225': 3 },
                GWETTOP: { '20261224': 0.55, '20261225': 0.58 },
                GWETROOT: { '20261224': 0.6, '20261225': 0.61 },
                WS2M: { '20261224': 2.0, '20261225': 2.1 },
              },
            },
          },
        };
      }
      if (url.includes('api.open-meteo.com/v1/forecast') && url.includes('hourly=soil_temperature_0cm')) {
        openMeteoCalls++;
        return {
          data: {
            daily: {
              time: ['2026-12-25', '2026-12-26'],
              precipitation_sum: [1, 2],
              wind_speed_10m_max: [10, 12],
              et0_fao_evapotranspiration: [3, 3],
            },
            hourly: {
              ...hourlyFixture,
              soil_temperature_0cm: [24],
              soil_moisture_0_to_1cm: [0.3],
              temperature_2m: Array(48).fill(25),
              relative_humidity_2m: Array(48).fill(65),
              pressure_msl: Array(48).fill(1014),
            },
          },
        };
      }
      throw new Error('Mock skip: ' + url);
    };

    try {
      cacheNasaPorCoordenada.clear();
      const lat = -23.51;
      const lng = -51.41;

      const res1 = await buscarDadosNasaParaFrontEnd(lat, lng);
      assert.strictEqual(openMeteoCalls, 1);
      assert.ok(res1.janelaHorariaHoje, 'resultadoNasa deve incluir janelaHorariaHoje');
      assert.strictEqual(res1.janelaHorariaHoje.melhorJanela, '08h–09h, 17h');
      ok('1c. buscarDadosNasaParaFrontEnd propaga janelaHorariaHoje para resultadoNasa');

      // Hit dentro do TTL
      const res2 = await buscarDadosNasaParaFrontEnd(lat, lng);
      assert.strictEqual(openMeteoCalls, 1, 'Cache dentro do TTL não deve refazer chamadas');
      assert.strictEqual(res2.janelaHorariaHoje.melhorJanela, '08h–09h, 17h');

      // Expira manualmente o timestamp do cache
      const chaveCoord = `${lat.toFixed(2)}_${lng.toFixed(2)}`;
      const entry = cacheNasaPorCoordenada.get(chaveCoord);
      entry.ts = Date.now() - CACHE_NASA_TTL_MS - 1000;

      await buscarDadosNasaParaFrontEnd(lat, lng);
      assert.strictEqual(openMeteoCalls, 2, 'Cache expirado deve refazer chamadas externas');
      ok('2a. cacheNasaPorCoordenada expira após CACHE_NASA_TTL_MS');
    } finally {
      axios.get = origGet;
      cacheNasaPorCoordenada.clear();
    }
  }

  // --------------------------------------------------------------------------
  // 2b. TTL e chave completa em cacheDiagnosticoIa
  // --------------------------------------------------------------------------
  {
    cacheDiagnosticoIa.clear();
    const baseReq = normalizarFieldRequest({
      centroid: { lat: -24.05, lng: -52.38 },
      crop: 'Soja',
      currentRotation: 'Milho',
      plannedOperation: 'pulverizacao',
      plannedDate: '2026-12-27',
    });
    const baseNasa = {
      historicalRain: 30,
      predictedRain: 12,
      soilMoisture: 55,
      rootZoneMoisture: 58,
      windSpeed2m: 2.0,
      minPhysicalRisk: 'green',
    };

    const keyFor = (req, nasa) =>
      [
        req.centroid.lat.toFixed(2),
        req.centroid.lng.toFixed(2),
        req.crop,
        req.currentRotation,
        req.plannedOperation || '',
        req.plannedDate || '',
        nasa.predictedRain,
        nasa.windSpeed2m,
        nasa.soilMoisture,
        nasa.rootZoneMoisture ?? '',
      ].join('_');

    const sentinela = {
      risk: 'green',
      historicalRain: 30,
      predictedRain: 12,
      soilMoisture: 55,
      guidance: 'SENTINELA_CACHE_HIT',
      technicalReason: 'SENTINELA',
      actions: ['A1', 'A2', 'A3'],
      source: 'cache-test',
    };

    const kBase = keyFor(baseReq, baseNasa);
    cacheDiagnosticoIa.set(kBase, { data: sentinela, ts: Date.now() });

    const hit = await gerarAnaliseComClaude(baseReq, baseNasa);
    assert.strictEqual(hit.guidance, 'SENTINELA_CACHE_HIT');

    // Mudança em soilMoisture, rootZoneMoisture, plannedOperation e plannedDate deve dar cache miss
    const missSoil = await gerarAnaliseComClaude(baseReq, { ...baseNasa, soilMoisture: 85 });
    assert.notStrictEqual(missSoil.guidance, 'SENTINELA_CACHE_HIT');

    const missRoot = await gerarAnaliseComClaude(baseReq, { ...baseNasa, rootZoneMoisture: 88 });
    assert.notStrictEqual(missRoot.guidance, 'SENTINELA_CACHE_HIT');

    const missOp = await gerarAnaliseComClaude({ ...baseReq, plannedOperation: 'plantio' }, baseNasa);
    assert.notStrictEqual(missOp.guidance, 'SENTINELA_CACHE_HIT');

    const missDate = await gerarAnaliseComClaude({ ...baseReq, plannedDate: '2026-12-28' }, baseNasa);
    assert.notStrictEqual(missDate.guidance, 'SENTINELA_CACHE_HIT');

    // Expiração por TTL
    cacheDiagnosticoIa.set(kBase, { data: sentinela, ts: Date.now() - CACHE_IA_TTL_MS - 1000 });
    const missExpired = await gerarAnaliseComClaude(baseReq, baseNasa);
    assert.notStrictEqual(missExpired.guidance, 'SENTINELA_CACHE_HIT');
    assert.strictEqual(cacheDiagnosticoIa.has(kBase), false, 'Entrada expirada deve ser removida');

    cacheDiagnosticoIa.clear();
    ok('2b. cacheDiagnosticoIa respeita TTL e diferencia soilMoisture, rootZoneMoisture, plannedOperation e plannedDate');
  }

  // --------------------------------------------------------------------------
  // 3. Trava de SMS em avaliarCertezaAlertaSms e POST /api/analyze-field
  // --------------------------------------------------------------------------
  {
    const gateSimulado = avaliarCertezaAlertaSms(
      { predictedRain: 120, soilMoisture: 95, windSpeed2m: 8.0, minPhysicalRisk: 'red', nasaLive: true },
      { limites: { chuvaRedMm: 40, ventoRedKmh: 18, umidadeRedPct: 80 } },
      { fonte: 'INMET', severidade: 'Grande Perigo' },
      { isSimulated: true }
    );
    assert.strictEqual(gateSimulado.autorizado, false);
    ok('3a. avaliarCertezaAlertaSms bloqueia envio operacional quando isSimulated=true');

    // Teste HTTP em servidor efêmero: telefone_produtor explícito NÃO pode burlar trava em risco green/yellow ou simulateRisk
    const origPost = axios.post;
    let externalSmsCalls = 0;
    axios.post = async (url, ...rest) => {
      if (String(url).includes('twilio.com') || String(url).includes('simplesmsgateway')) {
        externalSmsCalls++;
      }
      return origPost.call(axios, url, ...rest);
    };

    const server = app.listen(0);
    try {
      const { port } = server.address();
      const baseUrl = `http://127.0.0.1:${port}/api/analyze-field`;

      for (const sim of ['green', 'yellow', 'red']) {
        const resp = await fetch(baseUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            centroid: { lat: -24.045, lng: -52.383 },
            crop: 'Soja',
            simulateRisk: sim,
            telefone_produtor: '+5544999998888',
          }),
        });
        assert.strictEqual(resp.status, 200);
        const json = await resp.json();
        assert.ok(['green', 'yellow', 'red'].includes(json.risk));
        assert.strictEqual(json.smsAlert, null, `simulateRisk=${sim} não deve disparar smsAlert`);
      }

      assert.strictEqual(externalSmsCalls, 0, 'Nenhuma chamada externa de SMS deve ocorrer em simulações');
      ok('3b. POST /api/analyze-field não dispara SMS com telefone_produtor em simulateRisk green/yellow/red');
    } finally {
      axios.post = origPost;
      await new Promise((resolve) => server.close(resolve));
    }
  }

  console.log(`\n🎉 TODOS OS ${passed} TESTES DE CORREÇÃO PASSARAM!`);
}

runTests().catch((err) => {
  console.error('❌ Falha nos testes:', err);
  process.exit(1);
});
