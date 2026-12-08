const { PDFDocument, rgb, StandardFonts } = require('pdf-lib');
const { EMPRESA_CONFIG } = require('../config/empresa');

/**
 * Generador de informe oficial en PDF del Registro de Jornada Laboral
 * Conforme al Real Decreto-ley 8/2019 y art. 34.9 del Estatuto de los Trabajadores.
 * Validez legal directa ante la Inspección de Trabajo y Seguridad Social (ITSS).
 */
const generateTimeRecordPDF = async ({
  empresa = EMPRESA_CONFIG,
  trabajador = {
    nombre: 'Operario',
    dni: 'Sin DNI registrado',
    rol: 'operario',
    esGeneral: false
  },
  mes = '2026-10',
  resumen = {
    dias: [],
    totalHorasOrdinarias: 0,
    totalHorasExtra: 0,
    totalHorasTrabajadas: 0
  }
}) => {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // Dimensiones A4 estándar en puntos (ancho x alto)
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 36;
  const contentWidth = pageWidth - margin * 2;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  // Formato legible del mes
  const [añoStr, mesStr] = mes.split('-');
  const nombresMeses = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
  ];
  const nombreMes = nombresMeses[parseInt(mesStr, 10) - 1] || mesStr;
  const periodoTexto = `${nombreMes} de ${añoStr}`;

  // Helper para dibujar texto con sanitización para WinAnsi (evita error con emojis)
  const drawText = (text, x, yPos, options = {}) => {
    const {
      font = fontRegular,
      size = 9,
      color = rgb(0.12, 0.16, 0.22)
    } = options;
    const sanitized = String(text ?? '').replace(/[^\x00-\xFF]/g, '');
    if (!sanitized) return;
    page.drawText(sanitized, { x, y: yPos, font, size, color });
  };

  // Helper para dibujar líneas
  const drawLine = (x1, y1, x2, y2, color = rgb(0.8, 0.85, 0.9), thickness = 1) => {
    page.drawLine({
      start: { x: x1, y: y1 },
      end: { x: x2, y: y2 },
      color,
      thickness
    });
  };

  // Helper para dibujar cajas / rectángulos rellenos
  const drawRect = (x, yPos, width, height, fillColor, borderColor = null) => {
    page.drawRectangle({
      x,
      y: yPos,
      width,
      height,
      color: fillColor,
      borderColor: borderColor || undefined,
      borderWidth: borderColor ? 1 : 0
    });
  };

  // Control automático de salto de página
  const ensureSpace = (neededHeight) => {
    if (y - neededHeight < margin + 16) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
      return true;
    }
    return false;
  };

  const formatMadridTimeOnly = (dateVal) => {
    if (!dateVal) return '--:--';
    return new Intl.DateTimeFormat('es-ES', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Europe/Madrid'
    }).format(new Date(dateVal));
  };

  const formatMadridDateTime = (dateVal) => {
    if (!dateVal) return '-';
    return new Intl.DateTimeFormat('es-ES', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Europe/Madrid'
    }).format(new Date(dateVal));
  };

  const wrapText = (text, maxChars = 94) => {
    const clean = String(text ?? '').replace(/[^\x00-\xFF]/g, '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    const words = clean.split(' ');
    const lines = [];
    let current = '';
    words.forEach((w) => {
      if (!current) {
        current = w;
      } else if (`${current} ${w}`.length <= maxChars) {
        current = `${current} ${w}`;
      } else {
        lines.push(current);
        current = w;
      }
    });
    if (current) lines.push(current);
    return lines;
  };

  // ==========================================
  // 1. CABECERA INSTITUCIONAL
  // ==========================================
  // Barra superior decorativa
  drawRect(margin, y - 6, contentWidth, 6, rgb(0.09, 0.38, 0.74)); // Azul primario
  y -= 24;

  drawText('APGgestor - REGISTRO OFICIAL DE JORNADA LABORAL', margin, y, {
    font: fontBold,
    size: 15,
    color: rgb(0.06, 0.16, 0.38)
  });
  y -= 14;

  drawText('DOCUMENTO OBLIGATORIO CONFORME AL REAL DECRETO-LEY 8/2019 (ART. 34.9 ESTATUTO DE LOS TRABAJADORES)', margin, y, {
    font: fontBold,
    size: 7.5,
    color: rgb(0.35, 0.42, 0.52)
  });
  y -= 18;

  // ==========================================
  // 2. BLOQUES DE DATOS (EMPRESA Y TRABAJADOR)
  // ==========================================
  const boxHeight = 62;
  const colWidth = (contentWidth - 12) / 2;

  // Caja Empresa
  drawRect(margin, y - boxHeight, colWidth, boxHeight, rgb(0.96, 0.98, 1.0), rgb(0.8, 0.87, 0.96));
  drawText('DATOS DE LA EMPRESA', margin + 10, y - 14, { font: fontBold, size: 8.5, color: rgb(0.09, 0.38, 0.74) });
  drawText(`Razón Social: ${empresa.nombre}`, margin + 10, y - 28, { size: 8 });
  drawText(`NIF/CIF: ${empresa.nif}`, margin + 10, y - 41, { size: 8 });
  drawText(`Domicilio: ${empresa.direccion || 'Domicilio Social'}`, margin + 10, y - 54, { size: 8 });

  // Caja Trabajador
  const col2X = margin + colWidth + 12;
  drawRect(col2X, y - boxHeight, colWidth, boxHeight, rgb(0.96, 0.98, 1.0), rgb(0.8, 0.87, 0.96));
  drawText('DATOS DEL TRABAJADOR / PERÍODO', col2X + 10, y - 14, { font: fontBold, size: 8.5, color: rgb(0.09, 0.38, 0.74) });
  drawText(
    trabajador.esGeneral ? `Ámbito: ${trabajador.nombre}` : `Nombre: ${trabajador.nombre}`,
    col2X + 10,
    y - 28,
    { font: fontBold, size: 8 }
  );
  drawText(
    `DNI/NIE: ${trabajador.dni || 'Sin DNI registrado'}`,
    col2X + 10,
    y - 41,
    { size: 8 }
  );
  drawText(`Categoría: ${trabajador.rol?.toUpperCase()} | Mes: ${periodoTexto}`, col2X + 10, y - 54, { size: 8 });

  y -= (boxHeight + 20);

  // ==========================================
  // 3. TABLA DE REGISTROS DIARIOS
  // ==========================================
  const columns = [
    { label: 'FECHA', width: 52 },
    { label: 'TRABAJADOR / DNI', width: 113 },
    { label: 'ENTRADA', width: 42 },
    { label: 'INI PAUSA', width: 46 },
    { label: 'FIN PAUSA', width: 46 },
    { label: 'SALIDA', width: 42 },
    { label: 'H. ORD.', width: 40 },
    { label: 'H. EXT.', width: 40 },
    { label: 'TOTAL', width: 42 },
    { label: 'ESTADO', width: 60 }
  ];

  // Encabezado de la tabla
  const headerHeight = 20;
  drawRect(margin, y - headerHeight, contentWidth, headerHeight, rgb(0.12, 0.22, 0.38));
  let curX = margin + 4;
  columns.forEach(col => {
    drawText(col.label, curX, y - 14, { font: fontBold, size: 7, color: rgb(1, 1, 1) });
    curX += col.width;
  });
  y -= headerHeight;

  // Filas de días
  const rowHeight = 16;
  const dias = resumen.dias || [];

  for (let i = 0; i < dias.length; i++) {
    // Si la tabla supera el margen inferior, creamos una nueva página
    if (y - rowHeight < margin + 110) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;

      // Reimprimir encabezado en nueva página
      drawRect(margin, y - headerHeight, contentWidth, headerHeight, rgb(0.12, 0.22, 0.38));
      curX = margin + 4;
      columns.forEach(col => {
        drawText(col.label, curX, y - 14, { font: fontBold, size: 7, color: rgb(1, 1, 1) });
        curX += col.width;
      });
      y -= headerHeight;
    }

    const dia = dias[i];
    const isEven = i % 2 === 0;
    if (isEven) {
      drawRect(margin, y - rowHeight, contentWidth, rowHeight, rgb(0.97, 0.98, 0.99));
    }

    const primerReg = dia.registros && dia.registros[0];
    const nombreEmp = primerReg?.usuario?.nombre || primerReg?.usuarioNombre || dia.usuarioNombre || trabajador.nombre || 'Empleado';
    const dniEmp = primerReg?.usuario?.dni || primerReg?.usuarioDni || dia.usuarioDni || (!trabajador.esGeneral && trabajador.dni && trabajador.dni !== 'Sin DNI registrado' ? trabajador.dni : '');
    const etiquetaTrabajador = dniEmp ? `${nombreEmp} (${dniEmp})` : nombreEmp;
    const trabajadorRecortado = etiquetaTrabajador.length > 26 ? `${etiquetaTrabajador.slice(0, 24)}..` : etiquetaTrabajador;

    curX = margin + 4;
    drawText(dia.fecha || '-', curX, y - 11, { size: 7 });
    curX += columns[0].width;

    drawText(trabajadorRecortado, curX, y - 11, { size: 6.8 });
    curX += columns[1].width;

    drawText(dia.entrada || '--:--', curX, y - 11, { size: 7.2, font: dia.entrada ? fontBold : fontRegular });
    curX += columns[2].width;

    drawText(dia.pausaInicio || '--:--', curX, y - 11, { size: 7.2 });
    curX += columns[3].width;

    drawText(dia.pausaFin || '--:--', curX, y - 11, { size: 7.2 });
    curX += columns[4].width;

    drawText(dia.salida || '--:--', curX, y - 11, { size: 7.2, font: dia.salida ? fontBold : fontRegular });
    curX += columns[5].width;

    drawText(dia.horasOrdinarias ? `${dia.horasOrdinarias.toFixed(2)}h` : '0.00h', curX, y - 11, { size: 7.2 });
    curX += columns[6].width;

    drawText(dia.horasExtra ? `${dia.horasExtra.toFixed(2)}h` : '0.00h', curX, y - 11, {
      size: 7.2,
      color: dia.horasExtra > 0 ? rgb(0.75, 0.1, 0.1) : rgb(0.4, 0.45, 0.5),
      font: dia.horasExtra > 0 ? fontBold : fontRegular
    });
    curX += columns[7].width;

    drawText(dia.totalHoras ? `${dia.totalHoras.toFixed(2)}h` : '0.00h', curX, y - 11, { font: fontBold, size: 7.2 });
    curX += columns[8].width;

    const estadoGeo = dia.cierreAutomatico
      ? 'Cierre Auto'
      : (dia.geolocalizacion ? 'GPS Verificado' : (dia.manual ? 'Manual Audit.' : 'Registrado'));
    drawText(estadoGeo, curX, y - 11, {
      size: 6.8,
      color: dia.manual ? rgb(0.8, 0.4, 0.0) : rgb(0.2, 0.5, 0.2)
    });

    drawLine(margin, y - rowHeight, margin + contentWidth, y - rowHeight, rgb(0.9, 0.93, 0.96), 0.5);
    y -= rowHeight;
  }

  y -= 10;

  // ==========================================
  // 4. TOTALES Y CÓMPUTO MENSUAL
  // ==========================================
  const totalBoxHeight = 36;
  ensureSpace(totalBoxHeight + 16);
  drawRect(margin, y - totalBoxHeight, contentWidth, totalBoxHeight, rgb(0.93, 0.96, 1.0), rgb(0.75, 0.84, 0.95));

  drawText(`TOTAL HORAS ORDINARIAS: ${resumen.totalHorasOrdinarias?.toFixed(2) || '0.00'} h`, margin + 14, y - 16, {
    font: fontBold,
    size: 8.5,
    color: rgb(0.09, 0.38, 0.74)
  });

  drawText(`TOTAL HORAS EXTRAORDINARIAS: ${resumen.totalHorasExtra?.toFixed(2) || '0.00'} h`, margin + 195, y - 16, {
    font: fontBold,
    size: 8.5,
    color: (resumen.totalHorasExtra || 0) > 0 ? rgb(0.75, 0.1, 0.1) : rgb(0.2, 0.25, 0.35)
  });

  drawText(`TOTAL EFECTIVO TRABAJADO: ${resumen.totalHorasTrabajadas?.toFixed(2) || '0.00'} h`, margin + 375, y - 16, {
    font: fontBold,
    size: 8.5,
    color: rgb(0.06, 0.16, 0.38)
  });

  drawText(`* Conforme a la legislación vigente, se conservará este registro por un periodo mínimo de cuatro (4) años.`, margin + 14, y - 29, {
    size: 6.5,
    color: rgb(0.4, 0.45, 0.5)
  });

  y -= (totalBoxHeight + 18);

  // ==========================================
  // 4B. DETALLE DE ALTAS MANUALES Y MODIFICACIONES AUDITADAS (RD-LEY 8/2019)
  // ==========================================
  const tipoLabelsPdf = {
    ENTRADA: 'Entrada',
    PAUSA_INICIO: 'Pausa (Inicio)',
    PAUSA_FIN: 'Pausa (Fin)',
    SALIDA: 'Salida'
  };

  const eventosAuditoria = [];
  dias.forEach((dia) => {
    (dia.registros || []).forEach((reg) => {
      const regNombre = reg.usuario?.nombre || reg.usuarioNombre || dia.usuarioNombre || trabajador.nombre || 'Empleado';
      const regDni = reg.usuario?.dni || reg.usuarioDni || dia.usuarioDni || '';
      const empleadoLabel = regDni ? `${regNombre} (${regDni})` : regNombre;
      const trails = Array.isArray(reg.auditTrail) ? reg.auditTrail : [];

      trails.forEach((audit) => {
        eventosAuditoria.push({
          fecha: reg.fecha || dia.fecha || '-',
          empleado: empleadoLabel,
          tipoActual: tipoLabelsPdf[reg.tipo] || reg.tipo,
          horaActual: formatMadridTimeOnly(reg.timestamp),
          audit
        });
      });
    });
  });

  if (eventosAuditoria.length > 0) {
    ensureSpace(46);
    drawText(
      `REGISTRO DE ALTAS MANUALES Y MODIFICACIONES AUDITADAS (${eventosAuditoria.length})`,
      margin,
      y - 10,
      { font: fontBold, size: 8.5, color: rgb(0.55, 0.25, 0.02) }
    );
    y -= 18;

    eventosAuditoria.forEach((ev) => {
      const audit = ev.audit;
      const autor = audit.nombreModificador || audit.modificadoPor?.nombre || 'Administrador';
      const fechaMod = formatMadridDateTime(audit.fechaModificacion);

      let lineaCambio = null;
      if (audit.valoresAnteriores) {
        const antTipo = tipoLabelsPdf[audit.valoresAnteriores.tipo] || audit.valoresAnteriores.tipo || '-';
        const antHora = formatMadridTimeOnly(audit.valoresAnteriores.timestamp);
        const antFecha = audit.valoresAnteriores.fecha || '-';

        const nvoTipoRaw = audit.valoresNuevos?.tipo || audit.valoresAnteriores.tipo;
        const nvoTipo = tipoLabelsPdf[nvoTipoRaw] || nvoTipoRaw || '-';
        const nvoHora = audit.valoresNuevos?.timestamp
          ? formatMadridTimeOnly(audit.valoresNuevos.timestamp)
          : antHora;
        const nvoFecha = audit.valoresNuevos?.fecha || antFecha;

        lineaCambio = `Cambio: ${antTipo} ${antHora} (${antFecha})  ->  ${nvoTipo} ${nvoHora} (${nvoFecha})`;
      }

      const motivoLines = wrapText(`Motivo justificado: "${audit.motivo || 'Sin especificar'}"`, 96);
      const cardHeight = 28 + (lineaCambio ? 11 : 0) + (motivoLines.length * 10) + 6;

      ensureSpace(cardHeight + 6);
      drawRect(margin, y - cardHeight, contentWidth, cardHeight, rgb(1.0, 0.98, 0.94), rgb(0.95, 0.82, 0.55));

      let lineY = y - 12;
      drawText(
        `[${ev.fecha}] ${ev.empleado} - ${ev.tipoActual} (${ev.horaActual}) | ${audit.cambio || 'Intervención auditada'}`,
        margin + 8,
        lineY,
        { font: fontBold, size: 7.3, color: rgb(0.15, 0.18, 0.24) }
      );
      lineY -= 11;

      drawText(`Autor: ${autor} | Fecha modificación (Madrid): ${fechaMod}`, margin + 8, lineY, {
        size: 7,
        color: rgb(0.38, 0.42, 0.48)
      });
      lineY -= 11;

      if (lineaCambio) {
        drawText(lineaCambio, margin + 8, lineY, {
          size: 7,
          color: rgb(0.09, 0.35, 0.65)
        });
        lineY -= 11;
      }

      motivoLines.forEach((mLine) => {
        drawText(mLine, margin + 8, lineY, {
          font: fontBold,
          size: 7,
          color: rgb(0.48, 0.22, 0.02)
        });
        lineY -= 10;
      });

      y -= (cardHeight + 6);
    });

    y -= 6;
  }

  // ==========================================
  // 5. SECCIÓN DE FIRMAS OBLIGATORIAS (ITSS)
  // ==========================================
  const signBoxHeight = 65;
  ensureSpace(signBoxHeight + 26);
  const signColWidth = (contentWidth - 20) / 2;

  // Caja Firma Empresa
  drawRect(margin, y - signBoxHeight, signColWidth, signBoxHeight, rgb(1, 1, 1), rgb(0.8, 0.85, 0.9));
  drawText('POR LA EMPRESA (Firma y Sello):', margin + 10, y - 14, { font: fontBold, size: 7.5, color: rgb(0.2, 0.25, 0.35) });
  drawLine(margin + 15, y - 48, margin + signColWidth - 15, y - 48, rgb(0.6, 0.65, 0.7), 0.8);
  drawText(`Fdo. ${empresa.representante || empresa.nombre}`, margin + 15, y - 58, { size: 7, color: rgb(0.5, 0.55, 0.6) });

  // Caja Firma Trabajador
  const signCol2X = margin + signColWidth + 20;
  drawRect(signCol2X, y - signBoxHeight, signColWidth, signBoxHeight, rgb(1, 1, 1), rgb(0.8, 0.85, 0.9));
  drawText('LA PERSONA TRABAJADORA (Conforme):', signCol2X + 10, y - 14, { font: fontBold, size: 7.5, color: rgb(0.2, 0.25, 0.35) });
  drawLine(signCol2X + 15, y - 48, signCol2X + signColWidth - 15, y - 48, rgb(0.6, 0.65, 0.7), 0.8);
  drawText(
    trabajador.esGeneral
      ? 'Fdo. Plantilla General (detalle individual en tabla)'
      : `Fdo. ${trabajador.nombre} (DNI: ${trabajador.dni || 'Sin DNI'})`,
    signCol2X + 15,
    y - 58,
    { size: 7, color: rgb(0.5, 0.55, 0.6) }
  );

  y -= (signBoxHeight + 14);

  // Pie de página legal
  drawText('Documento generado digitalmente por APGgestor - Cumple con la Guía sobre Registro de Jornada de la Dirección General de Trabajo.', margin, y, {
    size: 6.5,
    color: rgb(0.5, 0.55, 0.6)
  });

  const pdfBytes = await pdfDoc.save();
  return Buffer.from(pdfBytes);
};

module.exports = {
  generateTimeRecordPDF
};
