/**
 * Configuración centralizada de datos legales de la empresa para informes oficiales
 * (Inspección de Trabajo, CSV/Excel y certificados de jornada laboral).
 */
const EMPRESA_CONFIG = {
  nombre: process.env.EMPRESA_NOMBRE || 'APG Instalaciones Eléctricas S.L.',
  nif: process.env.EMPRESA_CIF || 'B81266447',
  direccion: process.env.EMPRESA_DIRECCION || 'Calle de Antonio Vicent, 42, 28019 Madrid',
  representante: process.env.EMPRESA_REPRESENTANTE || 'APG Instalaciones Eléctricas S.L.'
};

module.exports = {
  EMPRESA_CONFIG
};

