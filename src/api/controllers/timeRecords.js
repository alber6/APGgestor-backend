const TimeRecord = require('../models/TimeRecord');
const User = require('../models/User');
const LeaveRequest = require('../models/LeaveRequest');
const { generateTimeRecordPDF } = require('../../utils/timeRecordPdf');
const { EMPRESA_CONFIG } = require('../../config/empresa');

// Helper para obtener la fecha 'YYYY-MM-DD' en la zona horaria de España
const getMadridDateString = (date = new Date()) => {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(date);
};

// Helper para formatear horas y minutos HH:MM en España
const formatMadridTime = (date) => {
  if (!date) return '--:--';
  return new Intl.DateTimeFormat('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Madrid'
  }).format(new Date(date));
};

// Extrae partes numéricas de fecha/hora en zona horaria Europe/Madrid
const getMadridDateParts = (date = new Date()) => {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
  const parts = {};
  formatter.formatToParts(new Date(date)).forEach((p) => {
    if (p.type !== 'literal') {
      parts[p.type] = parseInt(p.value, 10);
    }
  });
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour === 24 ? 0 : parts.hour,
    minute: parts.minute,
    second: parts.second
  };
};

// Construye un objeto Date exacto para una fecha 'YYYY-MM-DD' y hora local en Europe/Madrid (maneja CET/CEST y servidores UTC)
const createMadridDate = (fechaStr, hour = 16, minute = 0, second = 0) => {
  const [year, month, day] = fechaStr.split('-').map(Number);
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute, second);

  const probe1 = getMadridDateParts(new Date(targetUtc));
  const madridAsUtc1 = Date.UTC(probe1.year, probe1.month - 1, probe1.day, probe1.hour, probe1.minute, probe1.second);
  let candidate = new Date(targetUtc - (madridAsUtc1 - targetUtc));

  const probe2 = getMadridDateParts(candidate);
  const madridAsUtc2 = Date.UTC(probe2.year, probe2.month - 1, probe2.day, probe2.hour, probe2.minute, probe2.second);
  if (madridAsUtc2 !== targetUtc) {
    candidate = new Date(candidate.getTime() + (targetUtc - madridAsUtc2));
  }
  return candidate;
};

const parseHHMMToMinutes = (hhmm) => {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

// Devuelve el horario normalizado del usuario (fallback: continua 08:00 - 16:00)
const getHorarioUsuario = (user) => {
  const tramosRaw = Array.isArray(user?.horario?.tramos) ? user.horario.tramos : [];
  const tramosValidos = tramosRaw
    .filter((t) => t && /^\d{2}:\d{2}$/.test(t.inicio) && /^\d{2}:\d{2}$/.test(t.fin))
    .map((t) => ({ inicio: t.inicio, fin: t.fin }))
    .sort((a, b) => parseHHMMToMinutes(a.inicio) - parseHHMMToMinutes(b.inicio));

  if (tramosValidos.length === 0) {
    return {
      tipoJornada: 'continua',
      tramos: [{ inicio: '08:00', fin: '16:00' }]
    };
  }

  return {
    tipoJornada: user?.horario?.tipoJornada || (tramosValidos.length > 1 ? 'partida' : 'continua'),
    tramos: tramosValidos
  };
};

// Determina la hora teórica de fin de tramo para una jornada/tramo abierto en fechaStr
const resolverFinTramoTeorico = (user, fechaStr, referenciaTimestamp) => {
  const horario = getHorarioUsuario(user);
  const tramos = horario.tramos;
  let tramoElegido = tramos[tramos.length - 1];

  if (tramos.length === 1) {
    tramoElegido = tramos[0];
  } else {
    const refParts = getMadridDateParts(referenciaTimestamp);
    const refMin = refParts.hour * 60 + refParts.minute;

    tramoElegido = tramos[tramos.length - 1];
    for (let i = 0; i < tramos.length - 1; i++) {
      const finActual = parseHHMMToMinutes(tramos[i].fin);
      const inicioSiguiente = parseHHMMToMinutes(tramos[i + 1].inicio);
      const frontera = Math.max(finActual, Math.floor((finActual + inicioSiguiente) / 2));
      if (refMin < frontera) {
        tramoElegido = tramos[i];
        break;
      }
    }
  }

  const [finH, finM] = tramoElegido.fin.split(':').map(Number);
  const finDate = createMadridDate(fechaStr, finH, finM, 0);

  return {
    tipoJornada: horario.tipoJornada,
    tramo: tramoElegido,
    finHoraStr: tramoElegido.fin,
    finDate
  };
};

// Evalúa si una ENTRADA se realiza fuera del horario asignado (margen 30 min antes del inicio hasta fin de tramo)
const evaluarEntradaFueraDeHorario = (user, timestamp) => {
  const horario = getHorarioUsuario(user);
  const parts = getMadridDateParts(timestamp);
  const entradaMin = parts.hour * 60 + parts.minute;
  const MARGEN_ANTES_MIN = 30;

  const dentroDeAlgunTramo = horario.tramos.some((t) => {
    const inicioMin = parseHHMMToMinutes(t.inicio) - MARGEN_ANTES_MIN;
    const finMin = parseHHMMToMinutes(t.fin);
    return entradaMin >= inicioMin && entradaMin <= finMin;
  });

  return {
    fueraDeHorario: !dentroDeAlgunTramo,
    horarioTexto: horario.tramos.map((t) => `${t.inicio}-${t.fin}`).join(' / ')
  };
};

// Limpia el aviso automático de entrada fuera de horario en observaciones
const limpiarAvisoFueraHorarioObs = (obs) => {
  return String(obs || '')
    .replace(/(?:\s*\|\s*)?Entrada fuera de horario habitual \(Turno asignado: [^)]+\)/g, '')
    .replace(/^\s*\|\s*|\s*\|\s*$/g, '')
    .trim();
};

/**
 * Función auxiliar para agrupar registros por jornada (empleado + fecha) y calcular:
 * - Hora de entrada
 * - Hora inicio y fin de pausas
 * - Hora de salida
 * - Horas ordinarias (hasta 8h/día)
 * - Horas extraordinarias (exceso sobre 8h/día)
 * - Horas totales y duración de pausas
 */
const calcularJornadas = (registros, permisosAprobados = []) => {
  // Agrupar registros por (usuarioId + '_' + fecha 'YYYY-MM-DD') para no mezclar empleados en vista global
  const agrupadoPorEmpleadoDia = {};

  registros.forEach((reg) => {
    const userObj = reg.usuario && typeof reg.usuario === 'object' ? reg.usuario : null;
    const nombreSnapshot = (reg.usuarioNombre || '').trim();
    const uId = userObj?._id
      ? String(userObj._id)
      : (reg.usuario ? String(reg.usuario) : `huerfano__${nombreSnapshot || 'eliminado'}`);
    const f = reg.fecha;
    const clave = `${uId}__${f}`;
    if (!agrupadoPorEmpleadoDia[clave]) {
      agrupadoPorEmpleadoDia[clave] = {
        usuarioId: uId,
        usuario: userObj,
        usuarioNombreSnapshot: nombreSnapshot,
        usuarioDniSnapshot: (reg.usuarioDni || '').trim(),
        esHuerfano: !userObj,
        fecha: f,
        registros: []
      };
    }
    agrupadoPorEmpleadoDia[clave].registros.push(reg);
  });

  const diasCalculados = [];
  let totalHorasOrdinarias = 0;
  let totalHorasExtra = 0;
  let totalHorasTrabajadas = 0;

  // Mapa de días con permiso o vacaciones aprobadas
  const diasPermisoMap = {};
  permisosAprobados.forEach((perm) => {
    if (!perm.fechaInicio || !perm.fechaFin) return;
    let curr = new Date(perm.fechaInicio);
    const fin = new Date(perm.fechaFin);
    while (curr <= fin) {
      const fechaISO = curr.toISOString().split('T')[0];
      diasPermisoMap[fechaISO] = perm;
      curr.setDate(curr.getDate() + 1);
    }
  });

  // Ordenar grupos cronológicamente por fecha y luego por nombre
  const clavesOrdenadas = Object.keys(agrupadoPorEmpleadoDia).sort((a, b) => {
    const ga = agrupadoPorEmpleadoDia[a];
    const gb = agrupadoPorEmpleadoDia[b];
    const cmpFecha = ga.fecha.localeCompare(gb.fecha);
    if (cmpFecha !== 0) return cmpFecha;
    return (ga.usuario?.nombre || ga.usuarioNombreSnapshot || 'Empleado eliminado')
      .localeCompare(gb.usuario?.nombre || gb.usuarioNombreSnapshot || 'Empleado eliminado');
  });

    clavesOrdenadas.forEach((clave) => {
    const grupo = agrupadoPorEmpleadoDia[clave];
    const fechaStr = grupo.fecha;
    const regsDelDia = grupo.registros.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    const tienePermisoHoy = diasPermisoMap[fechaStr];

    let primeraEntrada = null;
    let ultimaSalida = null;
    let primeraPausaInicio = null;
    let primeraPausaFin = null;
    let tieneManual = false;
    let tieneCierreAutomatico = false;
    let tieneEntradaFueraHorario = false;
    let tieneGeo = false;

    // Calcular tiempo efectivo de trabajo y tiempo de pausa
    let minutosTrabajados = 0;
    let minutosPausa = 0;
    let entradaActual = null;
    let pausaActual = null;

    regsDelDia.forEach((r) => {
      if (r.origen === 'manual_admin' || (r.auditTrail && r.auditTrail.length > 0)) {
        tieneManual = true;
      }
      if (r.origen === 'cierre_automatico') {
        tieneCierreAutomatico = true;
      }
      if (r.fueraDeHorario) {
        tieneEntradaFueraHorario = true;
      }
      if (r.geolocalizacion && r.geolocalizacion.capturada) {
        tieneGeo = true;
      }

      if (r.tipo === 'ENTRADA') {
        if (!primeraEntrada) primeraEntrada = r.timestamp;
        entradaActual = new Date(r.timestamp);
      } else if (r.tipo === 'PAUSA_INICIO') {
        if (!primeraPausaInicio) primeraPausaInicio = r.timestamp;
        if (entradaActual) {
          minutosTrabajados += (new Date(r.timestamp) - entradaActual) / (1000 * 60);
          entradaActual = null;
        }
        pausaActual = new Date(r.timestamp);
      } else if (r.tipo === 'PAUSA_FIN') {
        if (!primeraPausaFin) primeraPausaFin = r.timestamp;
        if (pausaActual) {
          minutosPausa += Math.max(0, (new Date(r.timestamp) - pausaActual) / (1000 * 60));
          pausaActual = null;
        }
        entradaActual = new Date(r.timestamp);
      } else if (r.tipo === 'SALIDA') {
        ultimaSalida = r.timestamp;
        if (entradaActual) {
          minutosTrabajados += (new Date(r.timestamp) - entradaActual) / (1000 * 60);
          entradaActual = null;
        }
        if (pausaActual) {
          minutosPausa += Math.max(0, (new Date(r.timestamp) - pausaActual) / (1000 * 60));
          pausaActual = null;
        }
      }
    });

    const horasTotalesReales = Math.max(0, minutosTrabajados / 60);

    // Obtener horas de jornada teórica (según contrato/turno)
    const horario = getHorarioUsuario(grupo.usuario);
    let minsTeoricos = 0;
    horario.tramos.forEach((t) => {
      minsTeoricos += parseHHMMToMinutes(t.fin) - parseHHMMToMinutes(t.inicio);
    });
    const horasJornadaTeorica = minsTeoricos / 60;

    // Cálculo híbrido con margen de cortesía (15 min)
    const MARGEN_CORTESIA_HORAS = 15 / 60;
    let excesoPendiente = 0;
    let extrasAprobadas = 0;

    // Sumar extras ya validadas por el admin
    regsDelDia.forEach((r) => {
      if (r.estadoExceso === 'APROBADA') extrasAprobadas += r.horasExcesoValidadas || 0;
    });

    // Calcular exceso real si no hay permisos de ausencia
    if (!tienePermisoHoy) {
      const diferencia = horasTotalesReales - horasJornadaTeorica;
      if (diferencia > MARGEN_CORTESIA_HORAS) {
        // Si el admin no ha validado nada todavía, marcar como exceso pendiente
        const yaValidado = regsDelDia.some(
          (r) => r.tipo === 'SALIDA' && ['APROBADA', 'COMPENSADA', 'DESCARTADA'].includes(r.estadoExceso)
        );
        if (!yaValidado) {
          excesoPendiente = diferencia;
        }
      }
    }

    const horasOrdinariasDia = Math.min(horasJornadaTeorica, horasTotalesReales);

    totalHorasOrdinarias += horasOrdinariasDia;
    totalHorasExtra += extrasAprobadas;
    totalHorasTrabajadas += horasTotalesReales;

    diasCalculados.push({

      fecha: fechaStr,
      usuarioId: grupo.usuarioId,
      usuarioNombre: grupo.usuario?.nombre || grupo.usuarioNombreSnapshot || 'Empleado eliminado',
      usuarioDni: grupo.usuario?.dni || grupo.usuarioDniSnapshot || '',
      usuarioRol: grupo.usuario?.rol || 'operario',
      usuarioActivo: grupo.usuario ? grupo.usuario.activo !== false : false,
      esHuerfano: grupo.esHuerfano,
      usuarioHorario: horario,
      entrada: formatMadridTime(primeraEntrada),
      pausaInicio: formatMadridTime(primeraPausaInicio),
      pausaFin: formatMadridTime(primeraPausaFin),
      salida: formatMadridTime(ultimaSalida),
      minutosPausa: Math.round(minutosPausa),
      horasPausa: Math.max(0, minutosPausa / 60),
      horasOrdinarias: horasOrdinariasDia,
      horasExtra: extrasAprobadas,
      excesoPendiente: excesoPendiente,
      totalHoras: horasTotalesReales,
      manual: tieneManual,
      cierreAutomatico: tieneCierreAutomatico,
      tieneEntradaFueraHorario,
      geolocalizacion: tieneGeo,
      esVacaciones: Boolean(tienePermisoHoy),
      tipoPermiso: tienePermisoHoy ? `${tienePermisoHoy.tipo} (Ausencia Justificada)` : null,
      registros: regsDelDia,
      incidencia: !ultimaSalida && fechaStr !== getMadridDateString() ? 'Jornada no cerrada' : null
    });
  });

  // Integrar días de vacaciones / permisos aprobados donde el empleado no fichó (ausencia total justificada)
  Object.keys(diasPermisoMap).forEach((fechaPermiso) => {
    const yaRegistrado = diasCalculados.some((d) => d.fecha === fechaPermiso);
    if (!yaRegistrado) {
      const perm = diasPermisoMap[fechaPermiso];
      diasCalculados.push({
        fecha: fechaPermiso,
        entrada: perm.tipo,
        pausaInicio: '--:--',
        pausaFin: '--:--',
        salida: perm.tipo,
        minutosPausa: 0,
        horasPausa: 0,
        horasOrdinarias: 0,
        horasExtra: 0,
        totalHoras: 0,
        manual: false,
        cierreAutomatico: false,
        geolocalizacion: false,
        esVacaciones: true,
        tipoPermiso: `${perm.tipo} (Ausencia Justificada)`,
        trabajador: perm.usuario,
        registros: []
      });
    }
  });

  // Reordenar todos los días cronológicamente
  diasCalculados.sort((a, b) => a.fecha.localeCompare(b.fecha));

  return {
    dias: diasCalculados,
    totalHorasOrdinarias,
    totalHorasExtra,
    totalHorasTrabajadas
  };
};

// =========================================================================
// 1. REGISTRAR FICHAJE (ENTRADA, PAUSA, REANUDAR, SALIDA)
// =========================================================================
const punch = async (req, res) => {
  try {
    const usuarioId = req.user._id;
    const { tipo, geolocalizacion, observaciones, cierrePendiente } = req.body;

    const tiposValidos = ['ENTRADA', 'PAUSA_INICIO', 'PAUSA_FIN', 'SALIDA'];
    if (!tipo || !tiposValidos.includes(tipo)) {
      return res.status(400).json({
        message: 'Tipo de fichaje inválido. Valores permitidos: ENTRADA, PAUSA_INICIO, PAUSA_FIN, SALIDA'
      });
    }

    const now = new Date();
    const fechaHoy = getMadridDateString(now);
    let timestamp = now;
    let fecha = fechaHoy;
    let origen = 'dispositivo';
    let localObservaciones = observaciones || '';
    let direccionAproxExtra = '';
    let cierreAutomaticoInfo = null;
    let fueraDeHorarioFlag = false;
    let horarioTextoInfo = '';

    const usuarioDoc = await User.findById(usuarioId).select('horario nombre dni');
    const ultimoRegistro = await TimeRecord.findOne({ usuario: usuarioId }).sort({ timestamp: -1 });

    // Caso 1: Cierre automático de jornada abierta de un día anterior (PENDIENTE_CIERRE_ANTERIOR)
    if (tipo === 'SALIDA' && (cierrePendiente || (ultimoRegistro && ultimoRegistro.tipo !== 'SALIDA' && ultimoRegistro.fecha !== fechaHoy))) {
      if (!ultimoRegistro || ultimoRegistro.tipo === 'SALIDA') {
        return res.status(400).json({ message: 'No hay ninguna jornada pendiente abierta para cerrar.' });
      }

      const fechaOriginal = ultimoRegistro.fecha;
      const entradaDelTramo = await TimeRecord.findOne({
        usuario: usuarioId,
        fecha: fechaOriginal,
        tipo: 'ENTRADA',
        timestamp: { $lte: ultimoRegistro.timestamp }
      }).sort({ timestamp: -1 });

      const refTimestamp = entradaDelTramo ? entradaDelTramo.timestamp : ultimoRegistro.timestamp;
      const { finHoraStr, finDate } = resolverFinTramoTeorico(usuarioDoc, fechaOriginal, refTimestamp);

      // Salvaguarda: nunca registrar salida anterior/igual al último registro ni en el futuro
      if (finDate > ultimoRegistro.timestamp && finDate <= now) {
        timestamp = finDate;
      } else {
        const finDia = createMadridDate(fechaOriginal, 23, 59, 0);
        const candidato = finDia > ultimoRegistro.timestamp
          ? finDia
          : new Date(ultimoRegistro.timestamp.getTime() + 60 * 1000);
        timestamp = candidato <= now ? candidato : now;
      }

      const horaFinalMadrid = formatMadridTime(timestamp);
      fecha = fechaOriginal;
      origen = 'cierre_automatico';
      localObservaciones = observaciones || `Cierre automático a las ${horaFinalMadrid} por olvido de fichaje de salida (fin de tramo teórico ${finHoraStr})`;
      direccionAproxExtra = `Cierre automático fin de tramo (${horaFinalMadrid})`;
      cierreAutomaticoInfo = { fecha: fechaOriginal, hora: horaFinalMadrid, motivo: 'pendiente_dia_anterior' };
    }
    // Caso 2: Cierre tardío el mismo día (solo si supera el margen de cortesía de 45 min tras el fin del tramo)
    else if (tipo === 'SALIDA' && ultimoRegistro && ultimoRegistro.tipo !== 'SALIDA' && ultimoRegistro.fecha === fechaHoy) {
      const entradaDelTramo = await TimeRecord.findOne({
        usuario: usuarioId,
        fecha: fechaHoy,
        tipo: 'ENTRADA',
        timestamp: { $lte: ultimoRegistro.timestamp }
      }).sort({ timestamp: -1 });

      const refTimestamp = entradaDelTramo ? entradaDelTramo.timestamp : ultimoRegistro.timestamp;
      const { finHoraStr, finDate } = resolverFinTramoTeorico(usuarioDoc, fechaHoy, refTimestamp);

      const MARGEN_CORTESIA_SALIDA_MIN = 45;
      const limiteCortesiaSalida = new Date(finDate.getTime() + MARGEN_CORTESIA_SALIDA_MIN * 60 * 1000);

      if (now > limiteCortesiaSalida && ultimoRegistro.timestamp < finDate) {
        timestamp = finDate;
        fecha = fechaHoy;
        origen = 'cierre_automatico';
        localObservaciones = observaciones || `Cierre automático a las ${finHoraStr} (fin de tramo teórico por salida tardía)`;
        direccionAproxExtra = `Cierre automático fin de tramo (${finHoraStr})`;
        cierreAutomaticoInfo = { fecha: fechaHoy, hora: finHoraStr, motivo: 'cierre_tardio_mismo_dia' };
      }
    }
    // Salvaguarda adicional: si intenta iniciar ENTRADA teniendo una jornada pendiente de día anterior sin haber pulsado cerrar
    else if (tipo === 'ENTRADA' && ultimoRegistro && ultimoRegistro.tipo !== 'SALIDA' && ultimoRegistro.fecha !== fechaHoy) {
      return res.status(409).json({
        message: `Tienes una jornada pendiente de cierre del día ${ultimoRegistro.fecha}. Pulsa primero el botón de cierre automático para habilitar tu jornada de hoy.`
      });
    }

    // Control de ENTRADA fuera de horario habitual (no bloquea urgencias, pero deja aviso para administración)
    if (tipo === 'ENTRADA') {
      const evalHorario = evaluarEntradaFueraDeHorario(usuarioDoc, timestamp);
      if (evalHorario.fueraDeHorario) {
        fueraDeHorarioFlag = true;
        horarioTextoInfo = evalHorario.horarioTexto;
        const avisoTexto = `Entrada fuera de horario habitual (Turno asignado: ${evalHorario.horarioTexto})`;
        localObservaciones = localObservaciones ? `${localObservaciones} | ${avisoTexto}` : avisoTexto;
      }
    }

    const nuevoFichaje = new TimeRecord({
      usuario: usuarioId,
      usuarioNombre: usuarioDoc?.nombre || req.user.nombre || '',
      usuarioDni: usuarioDoc?.dni || req.user.dni || '',
      fueraDeHorario: fueraDeHorarioFlag,
      tipo,
      timestamp,
      fecha,
      geolocalizacion: {
        latitud: geolocalizacion?.latitud || null,
        longitud: geolocalizacion?.longitud || null,
        precision: geolocalizacion?.precision || null,
        capturada: Boolean(geolocalizacion?.latitud && geolocalizacion?.longitud),
        direccionAprox: geolocalizacion?.direccionAprox || direccionAproxExtra
      },
      dispositivo: req.headers['user-agent'] || 'Dispositivo Móvil / Web',
      origen,
      observaciones: localObservaciones
    });

    await nuevoFichaje.save();

    let message = `Fichaje de ${tipo} registrado con éxito`;
    if (cierreAutomaticoInfo) {
      message = `Jornada del ${cierreAutomaticoInfo.fecha} cerrada automáticamente a las ${cierreAutomaticoInfo.hora}.`;
    } else if (fueraDeHorarioFlag) {
      message = `Entrada registrada con aviso: fuera de tu horario habitual (${horarioTextoInfo}).`;
    }

    return res.status(201).json({
      message,
      fichaje: nuevoFichaje,
      cierreAutomatico: cierreAutomaticoInfo,
      fueraDeHorario: fueraDeHorarioFlag
    });
  } catch (error) {
    console.error('Error al registrar fichaje:', error);
    return res.status(500).json({
      message: 'Error al registrar el fichaje en el servidor',
      error: error.message
    });
  }
};

// =========================================================================
// 2. ESTADO ACTUAL DEL OPERARIO EN LA JORNADA
// =========================================================================
const getCurrentStatus = async (req, res) => {
  try {
    const usuarioId = req.user._id;
    const now = new Date();
    const fechaHoy = getMadridDateString(now);

    const usuarioDoc = await User.findById(usuarioId).select('horario');
    const horarioUsuario = getHorarioUsuario(usuarioDoc);

    // Obtener el último registro absoluto del usuario para detectar jornadas abiertas de días anteriores
    const ultimoRegistroAbsoluto = await TimeRecord.findOne({ usuario: usuarioId }).sort({ timestamp: -1 });

    let estado = 'FUERA'; // 'TRABAJANDO', 'EN_PAUSA', 'FUERA', 'PENDIENTE_CIERRE_ANTERIOR'
    let ultimoRegistro = null;
    let registrosHoy = await TimeRecord.find({
      usuario: usuarioId,
      fecha: fechaHoy
    }).sort({ timestamp: 1 });

    if (ultimoRegistroAbsoluto) {
      // 1. Detectar si hay un fichaje abierto de un día anterior (PENDIENTE_CIERRE_ANTERIOR)
      if (ultimoRegistroAbsoluto.tipo !== 'SALIDA' && ultimoRegistroAbsoluto.fecha !== fechaHoy) {
        const entradaDelTramo = await TimeRecord.findOne({
          usuario: usuarioId,
          fecha: ultimoRegistroAbsoluto.fecha,
          tipo: 'ENTRADA',
          timestamp: { $lte: ultimoRegistroAbsoluto.timestamp }
        }).sort({ timestamp: -1 });

        const refTs = entradaDelTramo ? entradaDelTramo.timestamp : ultimoRegistroAbsoluto.timestamp;
        const { finHoraStr, finDate, tipoJornada } = resolverFinTramoTeorico(
          usuarioDoc,
          ultimoRegistroAbsoluto.fecha,
          refTs
        );

        let horaCierreEfectiva = finHoraStr;
        if (finDate <= ultimoRegistroAbsoluto.timestamp) {
          const finDia = createMadridDate(ultimoRegistroAbsoluto.fecha, 23, 59, 0);
          const fallbackTs = finDia > ultimoRegistroAbsoluto.timestamp
            ? finDia
            : new Date(ultimoRegistroAbsoluto.timestamp.getTime() + 60 * 1000);
          horaCierreEfectiva = formatMadridTime(fallbackTs);
        }

        return res.json({
          estado: 'PENDIENTE_CIERRE_ANTERIOR',
          ultimoRegistro: ultimoRegistroAbsoluto,
          cierreAutomaticoPrevisto: {
            fecha: ultimoRegistroAbsoluto.fecha,
            hora: horaCierreEfectiva,
            tipoJornada
          },
          horario: horarioUsuario,
          registrosHoy: [],
          minutosTrabajadosHoy: 0,
          horasTrabajadasHoy: "0.00"
        });
      }

      // 2. Lógica normal para el día de hoy
      if (ultimoRegistroAbsoluto.fecha === fechaHoy) {
        ultimoRegistro = ultimoRegistroAbsoluto;
        if (ultimoRegistro.tipo === 'ENTRADA' || ultimoRegistro.tipo === 'PAUSA_FIN') {
          estado = 'TRABAJANDO';
        } else if (ultimoRegistro.tipo === 'PAUSA_INICIO') {
          estado = 'EN_PAUSA';
        } else if (ultimoRegistro.tipo === 'SALIDA') {
          estado = 'FUERA';
        }
      }
    }

    // Calcular minutos transcurridos hoy
    let minutosHoy = 0;
    let entradaMomento = null;

    registrosHoy.forEach((r) => {
      if (r.tipo === 'ENTRADA' || r.tipo === 'PAUSA_FIN') {
        entradaMomento = new Date(r.timestamp);
      } else if (r.tipo === 'PAUSA_INICIO' || r.tipo === 'SALIDA') {
        if (entradaMomento) {
          minutosHoy += (new Date(r.timestamp) - entradaMomento) / (1000 * 60);
          entradaMomento = null;
        }
      }
    });

    // Si actualmente está trabajando, sumar hasta el momento actual
    if (estado === 'TRABAJANDO' && entradaMomento) {
      minutosHoy += (now - entradaMomento) / (1000 * 60);
    }

    // Comprobar si el usuario tiene vacaciones o permiso APROBADO para el día de hoy
    const permisoHoy = await LeaveRequest.findOne({
      usuario: usuarioId,
      estado: 'APROBADA',
      fechaInicio: { $lte: fechaHoy },
      fechaFin: { $gte: fechaHoy }
    });

    if (permisoHoy && registrosHoy.length === 0) {
      estado = 'VACACIONES';
    }

    return res.json({
      estado,
      ultimoRegistro,
      horario: horarioUsuario,
      registrosHoy,
      minutosTrabajadosHoy: Math.round(minutosHoy),
      horasTrabajadasHoy: (minutosHoy / 60).toFixed(2),
      permisoHoy: permisoHoy ? {
        tipo: permisoHoy.tipo,
        fechaInicio: permisoHoy.fechaInicio,
        fechaFin: permisoHoy.fechaFin,
        comentarios: permisoHoy.comentariosOperario
      } : null
    });
  } catch (error) {
    console.error('Error al obtener estado horario:', error);
    return res.status(500).json({
      message: 'Error al consultar el estado de fichaje',
      error: error.message
    });
  }
};

// =========================================================================
// 3. MIS REGISTROS (TRANSPARENCIA LEGAL PARA EL OPERARIO)
// =========================================================================
const getMyRecords = async (req, res) => {
  try {
    const usuarioId = req.user._id;
    const { mes, fecha } = req.query;

    const filtro = { usuario: usuarioId };
    if (fecha) {
      filtro.fecha = fecha;
    } else if (mes) {
      filtro.fecha = { $regex: `^${mes}` };
    }

    const registros = await TimeRecord.find(filtro).sort({ timestamp: -1 });
    return res.json(registros);
  } catch (error) {
    return res.status(500).json({ message: 'Error al obtener registros', error: error.message });
  }
};

// =========================================================================
// 4. PANEL AUDITORÍA ADMINISTRADOR: LISTAR TODOS CON FILTROS Y CÓMPUTOS
// =========================================================================
const getAllRecords = async (req, res) => {
  try {
    const { usuarioId, mes, fecha } = req.query;
    const filtro = {};

    if (usuarioId && usuarioId !== 'todos') {
      filtro.usuario = usuarioId;
    }

    if (fecha) {
      filtro.fecha = fecha;
    } else if (mes) {
      // mes en formato 'YYYY-MM'
      filtro.fecha = { $regex: `^${mes}` };
    }

    const registros = await TimeRecord.find(filtro)
      .populate('usuario', 'nombre dni rol horario activo')
      .populate('auditTrail.modificadoPor', 'nombre rol')
      .sort({ timestamp: -1 });

    // Cálculo consolidado de horas si se filtra por usuario concreto o en general
    const calculo = calcularJornadas(registros);
    const totalHuerfanos = registros.filter((r) => !r.usuario).length;

    // Consultar permisos y vacaciones aprobadas para el período
    const filtroLeave = { estado: 'APROBADA' };
    if (usuarioId && usuarioId !== 'todos') {
      filtroLeave.usuario = usuarioId;
    }
    if (mes) {
      filtroLeave.$or = [
        { fechaInicio: { $regex: `^${mes}` } },
        { fechaFin: { $regex: `^${mes}` } }
      ];
    }
    const permisosAprobados = await LeaveRequest.find(filtroLeave).populate('usuario', 'nombre dni');

    return res.json({
      totalRegistros: registros.length,
      totalHuerfanos,
      resumen: calculo,
      registros,
      permisosAprobados
    });
  } catch (error) {
    console.error('Error al consultar registros de control horario:', error);
    return res.status(500).json({
      message: 'Error al consultar los registros de auditoría',
      error: error.message
    });
  }
};

// =========================================================================
// 5. ADMINISTRADOR: CREAR FICHAJE MANUAL (CON MOTIVO AUDITADO OBLIGATORIO)
// =========================================================================
const createManualRecord = async (req, res) => {
  try {
    const adminUser = req.user;
    const { usuarioId, tipo, timestamp, fecha, hora, observaciones, motivo } = req.body;

    if (!motivo || !motivo.trim()) {
      return res.status(400).json({
        message: 'Por cumplimiento legal (RD-ley 8/2019), es obligatorio indicar un motivo justificado para crear un fichaje manual.'
      });
    }

    if (!usuarioId || !tipo) {
      return res.status(400).json({ message: 'Faltan campos obligatorios: usuarioId y tipo.' });
    }

    const trabajador = await User.findById(usuarioId);
    if (!trabajador) {
      return res.status(404).json({ message: 'Trabajador no encontrado.' });
    }

    let fechaFichaje = timestamp ? new Date(timestamp) : new Date();
    if (fecha && hora && /^\d{4}-\d{2}-\d{2}$/.test(fecha) && /^\d{2}:\d{2}$/.test(hora)) {
      const [h, m] = hora.split(':').map(Number);
      fechaFichaje = createMadridDate(fecha, h, m, 0);
    }
    const fechaStr = getMadridDateString(fechaFichaje); // Forzar sincronización para evitar bug de horas a 0

    const nuevoFichaje = new TimeRecord({
      usuario: usuarioId,
      usuarioNombre: trabajador.nombre || '',
      usuarioDni: trabajador.dni || '',
      tipo,
      timestamp: fechaFichaje,
      fecha: fechaStr,
      origen: 'manual_admin',
      observaciones: observaciones || '',
      geolocalizacion: {
        capturada: false,
        direccionAprox: 'Registro añadido manualmente por la administración'
      },
      auditTrail: [
        {
          modificadoPor: adminUser._id,
          nombreModificador: adminUser.nombre,
          fechaModificacion: new Date(),
          cambio: `Alta manual de fichaje (${tipo})`,
          valoresNuevos: {
            tipo,
            timestamp: fechaFichaje,
            fecha: fechaStr
          },
          motivo: motivo.trim()
        }
      ]
    });

    await nuevoFichaje.save();

    return res.status(201).json({
      message: 'Fichaje manual creado y auditado conforme a la ley',
      fichaje: nuevoFichaje
    });
  } catch (error) {
    console.error('Error al crear fichaje manual:', error);
    return res.status(500).json({
      message: 'Error al dar de alta el fichaje manual',
      error: error.message
    });
  }
};

// =========================================================================
// 6. ADMINISTRADOR: MODIFICAR FICHAJE (CON AUDIT TRAIL Y MOTIVO OBLIGATORIO)
// =========================================================================
const updateRecord = async (req, res) => {
  try {
    const adminUser = req.user;
    const { id } = req.params;
    const { tipo, timestamp, fecha, hora, observaciones, motivo } = req.body;

    if (!motivo || !motivo.trim()) {
      return res.status(400).json({
        message: 'Por imperativo legal (RD-ley 8/2019), cualquier modificación exige un motivo justificado que quedará registrado en la auditoría inalterable.'
      });
    }

    const record = await TimeRecord.findById(id);
    if (!record) {
      return res.status(404).json({ message: 'Registro de fichaje no encontrado.' });
    }

    // Capturar valores anteriores para la pista de auditoría legal
    const valoresAnteriores = {
      tipo: record.tipo,
      timestamp: record.timestamp,
      fecha: record.fecha,
      observaciones: record.observaciones,
      fueraDeHorario: Boolean(record.fueraDeHorario)
    };

    const nuevosValores = {};
    if (tipo) {
      record.tipo = tipo;
      nuevosValores.tipo = tipo;
    }

    let nuevoTimestamp = null;
    if (fecha && hora && /^\d{4}-\d{2}-\d{2}$/.test(fecha) && /^\d{2}:\d{2}$/.test(hora)) {
      const [h, m] = hora.split(':').map(Number);
      nuevoTimestamp = createMadridDate(fecha, h, m, 0);
    } else if (timestamp) {
      nuevoTimestamp = new Date(timestamp);
    }

    if (nuevoTimestamp) {
      record.timestamp = nuevoTimestamp;
      record.fecha = getMadridDateString(nuevoTimestamp); // Forzar sincronización para evitar bug de horas a 0
      nuevosValores.timestamp = nuevoTimestamp;
      nuevosValores.fecha = record.fecha;
    }
    if (observaciones !== undefined) {
      record.observaciones = observaciones;
    }

    // Reevaluar fueraDeHorario en zona Europe/Madrid según el turno del empleado
    const trabajador = record.usuario ? await User.findById(record.usuario).select('horario') : null;
    const obsLimpia = limpiarAvisoFueraHorarioObs(record.observaciones);

    if (record.tipo === 'ENTRADA') {
      const evalHorario = evaluarEntradaFueraDeHorario(trabajador, record.timestamp);
      record.fueraDeHorario = evalHorario.fueraDeHorario;
      if (evalHorario.fueraDeHorario) {
        const avisoTexto = `Entrada fuera de horario habitual (Turno asignado: ${evalHorario.horarioTexto})`;
        record.observaciones = obsLimpia ? `${obsLimpia} | ${avisoTexto}` : avisoTexto;
      } else {
        record.observaciones = obsLimpia;
      }
    } else {
      record.fueraDeHorario = false;
      record.observaciones = obsLimpia;
    }

    if (record.observaciones !== valoresAnteriores.observaciones) {
      nuevosValores.observaciones = record.observaciones;
    }
    if (record.fueraDeHorario !== valoresAnteriores.fueraDeHorario) {
      nuevosValores.fueraDeHorario = record.fueraDeHorario;
    }

    // Registrar en Audit Trail inalterable
    record.auditTrail.push({
      modificadoPor: adminUser._id,
      nombreModificador: adminUser.nombre,
      fechaModificacion: new Date(),
      cambio: 'Modificación de registro horario por el Administrador',
      valoresAnteriores,
      valoresNuevos: nuevosValores,
      motivo: motivo.trim()
    });

    await record.save();

    return res.json({
      message: 'Registro horario actualizado con trazabilidad y auditoría legal completa',
      fichaje: record
    });
  } catch (error) {
    console.error('Error al actualizar fichaje:', error);
    return res.status(500).json({
      message: 'Error al actualizar el registro horario',
      error: error.message
    });
  }
};

// =========================================================================
// 6B. ADMINISTRADOR: VALIDAR EXCESO DE JORNADA (HORAS EXTRA)
// =========================================================================
const validateExceso = async (req, res) => {
  try {
    const adminUser = req.user;
    const { recordId } = req.params;
    const { estado, horasValidadas, motivo } = req.body;

    if (!['APROBADA', 'COMPENSADA', 'DESCARTADA'].includes(estado)) {
      return res.status(400).json({ message: 'Estado de exceso no válido' });
    }

    if (!motivo || motivo.trim().length < 5) {
      return res.status(400).json({ message: 'Se requiere una justificación detallada para la auditoría (mín. 5 caracteres)' });
    }

    const record = await TimeRecord.findById(recordId);
    if (!record || record.tipo !== 'SALIDA') {
      return res.status(404).json({ message: 'Registro de salida no encontrado para validar exceso.' });
    }

    const horasAnteriores = record.horasExcesoValidadas || 0;
    const estadoAnterior = record.estadoExceso || 'PENDIENTE';

    record.estadoExceso = estado;
    record.horasExcesoValidadas = (estado === 'APROBADA' || estado === 'COMPENSADA') ? (horasValidadas || 0) : 0;

    record.auditTrail.push({
      modificadoPor: adminUser._id,
      nombreModificador: adminUser.nombre,
      fechaModificacion: new Date(),
      cambio: `Validación de exceso de jornada: ${estado}`,
      valoresAnteriores: {
        estadoExceso: estadoAnterior,
        horasExcesoValidadas: horasAnteriores
      },
      valoresNuevos: {
        estadoExceso: estado,
        horasExcesoValidadas: record.horasExcesoValidadas
      },
      motivo: motivo.trim()
    });

    await record.save();

    return res.json({
      message: `Exceso gestionado como ${estado} correctamente`,
      fichaje: record
    });
  } catch (error) {
    console.error('Error al validar exceso:', error);
    return res.status(500).json({
      message: 'Error al procesar la validación de horas exceso',
      error: error.message
    });
  }
};

// =========================================================================
// 7. BLOQUEO LEGAL DE ELIMINACIÓN
// =========================================================================

const deleteRecord = async (req, res) => {
  return res.status(403).json({
    message: 'PROHIBIDA LA ELIMINACIÓN DIRECTA: Conforme al Real Decreto-ley 8/2019 y art. 34.9 del Estatuto de los Trabajadores, los registros de jornada son inalterables y deben conservarse durante un mínimo de 4 años para garantizar la seguridad jurídica ante la Inspección de Trabajo. Para rectificaciones, utilice la edición auditada con motivo justificado.'
  });
};

// =========================================================================
// 7B. LIMPIAR REGISTROS HUÉRFANOS (SOLO REGISTROS CUYO USUARIO FUE BORRADO FÍSICAMENTE)
// =========================================================================
const cleanOrphanRecords = async (req, res) => {
  try {
    const existingUserIds = await User.distinct('_id');
    const result = await TimeRecord.deleteMany({
      $or: [
        { usuario: null },
        { usuario: { $exists: false } },
        { usuario: { $nin: existingUserIds } }
      ]
    });

    return res.json({
      message: result.deletedCount > 0
        ? `🧹 Se han eliminado ${result.deletedCount} registro(s) huérfano(s) sin empleado en base de datos.`
        : 'No se encontraron registros huérfanos para limpiar.',
      deletedCount: result.deletedCount
    });
  } catch (error) {
    console.error('Error al limpiar registros huérfanos:', error);
    return res.status(500).json({
      message: 'Error al limpiar registros huérfanos',
      error: error.message
    });
  }
};

// =========================================================================
// 8. EXPORTACIÓN LEGAL EN CSV / EXCEL
// =========================================================================
const exportCSV = async (req, res) => {
  try {
    const { usuarioId, mes } = req.query;
    const mesConsultado = mes || getMadridDateString().substring(0, 7);

    const filtro = {
      fecha: { $regex: `^${mesConsultado}` }
    };
    if (usuarioId && usuarioId !== 'todos') {
      filtro.usuario = usuarioId;
    }

    const registros = await TimeRecord.find(filtro)
      .populate('usuario', 'nombre dni rol')
      .populate('auditTrail.modificadoPor', 'nombre')
      .sort({ timestamp: 1 });

    const calculo = calcularJornadas(registros);

    // Cabecera CSV en formato estándar en España (separado por punto y coma, UTF-8 con BOM para Excel)
    let csv = '\uFEFF';
    csv += 'INFORME OFICIAL DE REGISTRO HORARIO (Real Decreto-ley 8/2019)\n';
    csv += `Empresa: ${EMPRESA_CONFIG.nombre};CIF: ${EMPRESA_CONFIG.nif};Domicilio: ${EMPRESA_CONFIG.direccion};Mes: ${mesConsultado}\n\n`;
    csv += 'Fecha;Trabajador;DNI;Hora Entrada;Inicio Pausa;Fin Pausa;Hora Salida;Horas Ordinarias;Horas Extraordinarias;Total Horas;Geolocalización GPS;Modificado/Auditado;Motivo Última Modificación\n';

    calculo.dias.forEach((dia) => {
      // Buscar información del trabajador en los registros del día (o snapshot si fue borrado físicamente)
      const primerReg = dia.registros && dia.registros[0];
      const nombreTrabajador = primerReg?.usuario?.nombre || primerReg?.usuarioNombre || dia.usuarioNombre || 'Empleado eliminado';
      const dniTrabajador = primerReg?.usuario?.dni || primerReg?.usuarioDni || dia.usuarioDni || 'Sin DNI';

      const ultimoCambio = dia.registros.flatMap(r => r.auditTrail || []).slice(-1)[0];
      const motivoCambio = ultimoCambio ? `"${ultimoCambio.motivo.replace(/"/g, '""')}"` : 'Sin modificaciones';

      csv += [
        dia.fecha,
        nombreTrabajador,
        dniTrabajador,
        dia.entrada || '--:--',
        dia.pausaInicio || '--:--',
        dia.pausaFin || '--:--',
        dia.salida || '--:--',
        dia.horasOrdinarias.toFixed(2).replace('.', ','),
        dia.horasExtra.toFixed(2).replace('.', ','),
        dia.totalHoras.toFixed(2).replace('.', ','),
        dia.geolocalizacion ? 'Verificado GPS' : 'Manual',
        dia.manual ? 'SÍ (Auditado)' : 'NO',
        motivoCambio
      ].join(';') + '\n';
    });

    csv += '\n';
    csv += `;;;;;;TOTALES MENSUALES:;${calculo.totalHorasOrdinarias.toFixed(2).replace('.', ',')};${calculo.totalHorasExtra.toFixed(2).replace('.', ',')};${calculo.totalHorasTrabajadas.toFixed(2).replace('.', ',')};;;\n`;

    const filename = `Registro_Horario_${mesConsultado}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');

    return res.send(Buffer.from(csv, 'utf-8'));
  } catch (error) {
    console.error('Error al exportar CSV:', error);
    return res.status(500).json({ message: 'Error al generar CSV', error: error.message });
  }
};

// =========================================================================
// 9. EXPORTACIÓN LEGAL EN PDF OFICIAL (INSPECCIÓN DE TRABAJO)
// =========================================================================
const exportPDF = async (req, res) => {
  try {
    const { usuarioId, mes } = req.query;
    const mesConsultado = mes || getMadridDateString().substring(0, 7);

    const filtro = {
      fecha: { $regex: `^${mesConsultado}` }
    };

    let trabajadorInfo = {
      nombre: 'Plantilla General',
      dni: 'Detallado por empleado en tabla',
      rol: 'Operarios',
      esGeneral: true
    };

    if (usuarioId && usuarioId !== 'todos') {
      filtro.usuario = usuarioId;
      const user = await User.findById(usuarioId);
      if (user) {
        trabajadorInfo = {
          nombre: user.nombre,
          dni: user.dni || 'Sin DNI registrado',
          rol: user.rol || 'operario',
          esGeneral: false
        };
      }
    }

    const registros = await TimeRecord.find(filtro)
      .populate('usuario', 'nombre dni rol')
      .populate('auditTrail.modificadoPor', 'nombre rol')
      .sort({ timestamp: 1 });

    const calculo = calcularJornadas(registros);

    const pdfBuffer = await generateTimeRecordPDF({
      empresa: EMPRESA_CONFIG,
      trabajador: trabajadorInfo,
      mes: mesConsultado,
      resumen: calculo
    });

    const filename = `Registro_Jornada_${trabajadorInfo.nombre.replace(/\s+/g, '_')}_${mesConsultado}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');

    return res.send(pdfBuffer);
  } catch (error) {
    console.error('Error al generar PDF oficial de jornada:', error);
    return res.status(500).json({ message: 'Error al generar PDF oficial', error: error.message });
  }
};

module.exports = {
  punch,
  getCurrentStatus,
  getMyRecords,
  getAllRecords,
  createManualRecord,
  updateRecord,
  validateExceso,
  deleteRecord,
  cleanOrphanRecords,
  exportCSV,
  exportPDF
};

