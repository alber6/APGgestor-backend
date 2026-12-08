const User = require('../models/User');

const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const DNI_NIE_REGEX = /^([0-9]{8}[A-Z]|[XYZ][0-9]{7}[A-Z])$/;

const normalizarYValidarDni = (dniInput) => {
  if (dniInput === undefined || dniInput === null) return undefined;
  const limpio = String(dniInput).trim().toUpperCase().replace(/[\s-]/g, '');
  if (!limpio) return '';
  if (!DNI_NIE_REGEX.test(limpio)) {
    throw new Error('Formato de DNI/NIE inválido. Debe tener 8 números + letra (ej. 12345678Z) o NIE (ej. X1234567A).');
  }
  return limpio;
};

const toMinutes = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/**
 * Normaliza y valida el horario asignado a un empleado.
 * Por defecto: jornada continua 08:00 - 16:00.
 */
const validarYNormalizarHorario = (horarioInput) => {
  if (!horarioInput) {
    return {
      tipoJornada: 'continua',
      tramos: [{ inicio: '08:00', fin: '16:00' }]
    };
  }

  const tipoJornada = horarioInput.tipoJornada === 'partida' ? 'partida' : 'continua';
  const tramosRaw = Array.isArray(horarioInput.tramos) ? horarioInput.tramos : [];

  if (tramosRaw.length === 0) {
    return {
      tipoJornada,
      tramos: tipoJornada === 'partida'
        ? [{ inicio: '09:00', fin: '14:00' }, { inicio: '16:00', fin: '19:00' }]
        : [{ inicio: '08:00', fin: '16:00' }]
    };
  }

  const tramosLimitados = tipoJornada === 'continua' ? tramosRaw.slice(0, 1) : tramosRaw.slice(0, 2);

  const tramosValidados = tramosLimitados.map((t) => {
    const inicio = String(t?.inicio || '').trim();
    const fin = String(t?.fin || '').trim();
    if (!TIME_REGEX.test(inicio) || !TIME_REGEX.test(fin)) {
      throw new Error('Formato de hora inválido en los tramos del horario. Usa HH:MM.');
    }
    if (toMinutes(inicio) >= toMinutes(fin)) {
      throw new Error(`El inicio (${inicio}) debe ser anterior al fin (${fin}) en cada tramo.`);
    }
    return { inicio, fin };
  });

  tramosValidados.sort((a, b) => toMinutes(a.inicio) - toMinutes(b.inicio));

  if (tramosValidados.length === 2 && toMinutes(tramosValidados[0].fin) > toMinutes(tramosValidados[1].inicio)) {
    throw new Error('En jornada partida, el segundo tramo no puede empezar antes de que termine el primero.');
  }

  return {
    tipoJornada,
    tramos: tramosValidados
  };
};

// Obtener todos los usuarios (por defecto solo activos; incluirInactivos=true devuelve también bajas lógicas)
const getUsers = async (req, res) => {
  try {
    const filter = {};
    if (req.query.incluirInactivos !== 'true') {
      filter.activo = { $ne: false };
    }
    if (req.query.rol) {
      filter.rol = req.query.rol;
    }
    const users = await User.find(filter).select('-password').sort({ nombre: 1 });
    res.json(users);
  } catch (error) {
    res.status(500).json({ 
      message: 'Error al obtener la lista de usuarios', 
      error: error.message 
    });
  }
};

// Crear un nuevo usuario (admin u operario)
const createUser = async (req, res) => {
  try {
    const { nombre, password, rol, dni, email, horario } = req.body;

    if (!nombre || !password) {
      return res.status(400).json({ message: 'Nombre y contraseña son obligatorios' });
    }

    const horarioNormalizado = validarYNormalizarHorario(horario);
    const dniNormalizado = normalizarYValidarDni(dni);

    const newUser = new User({
      nombre: nombre.trim(),
      password,
      rol: rol || 'operario',
      ...(dniNormalizado !== undefined ? { dni: dniNormalizado } : {}),
      ...(email !== undefined ? { email: String(email).trim() } : {}),
      horario: horarioNormalizado
    });

    const savedUser = await newUser.save();

    res.status(201).json({
      message: 'Usuario creado con éxito',
      user: {
        _id: savedUser._id,
        nombre: savedUser.nombre,
        dni: savedUser.dni,
        email: savedUser.email,
        rol: savedUser.rol,
        horario: savedUser.horario,
        createdAt: savedUser.createdAt
      }
    });
  } catch (error) {
    res.status(400).json({
      message: 'Error al registrar el usuario',
      error: error.message
    });
  }
};

// Actualizar un usuario existente
const updateUser = async (req, res) => {
  try {
    const { nombre, password, rol, dni, email, horario } = req.body;

    const updates = {};
    if (nombre) updates.nombre = nombre.trim();
    if (password) updates.password = password;
    if (rol) updates.rol = rol;
    if (dni !== undefined) updates.dni = normalizarYValidarDni(dni);
    if (email !== undefined) updates.email = String(email).trim();
    if (horario !== undefined) {
      updates.horario = validarYNormalizarHorario(horario);
    }

    const updatedUser = await User.findByIdAndUpdate(
      req.params.id,
      updates,
      { new: true, runValidators: true }
    ).select('-password');
    
    if (!updatedUser) {
      return res.status(404).json({ message: 'Usuario no encontrado' });
    }

    res.json(updatedUser);
  } catch (error) {
    res.status(400).json({ 
      message: 'Error al actualizar el usuario', 
      error: error.message 
    });
  }
};

// Baja lógica de usuario: desactiva acceso y oculta de operarios activos conservando historial horario legal
const deleteUser = async (req, res) => {
  try {
    const deactivatedUser = await User.findByIdAndUpdate(
      req.params.id,
      { activo: false, fechaBaja: new Date() },
      { new: true }
    ).select('-password');

    if (!deactivatedUser) {
      return res.status(404).json({ message: 'Usuario no encontrado' });
    }

    res.json({
      message: 'Empleado dado de baja con éxito. Su historial horario legal se conserva íntegro.',
      user: deactivatedUser
    });
  } catch (error) {
    res.status(500).json({ 
      message: 'Error al dar de baja al usuario', 
      error: error.message 
    });
  }
};

module.exports = {
  getUsers,
  createUser,
  updateUser,
  deleteUser
};
