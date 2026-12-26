const Job = require('../models/Job');

/**
 * REGLA ESTRICTA DE VISIBILIDAD DE PDFs POR ROL:
 * - Si el usuario es 'admin', devuelve la lista de documentos completa.
 * - Si el usuario es 'operario' (o no especificado), filtra el array de documentos
 *   y devuelve ÚNICAMENTE los documentos de tipo 'plano_electrico'.
 */
const applyPdfRoleFilter = (jobDoc, userRole) => {
  if (!jobDoc) return jobDoc;
  const job = jobDoc.toObject ? jobDoc.toObject() : { ...jobDoc };

  if (userRole === 'operario') {
    job.documentos = (job.documentos || []).filter(
      doc => doc.tipo === 'plano_electrico'
    );
  }
  // Si userRole === 'admin', se devuelven todos los documentos completos
  return job;
};

// Obtener todos los trabajos (Populate) para el Dashboard de la oficina y del operario
const getJobs = async (req, res) => {
  try {
    const userRole = req.user?.rol || 'operario'; // Por defecto restrictivo
    const jobs = await Job.find()
      .populate('cliente', 'nombre telefono direccion tipo_vivienda')
      .populate('clienteFacturacion', 'nombre telefono direccion NIF CIF')
      .populate('clienteUbicacion', 'nombre telefono direccion')
      .populate('operario', 'nombre rol')
      .populate('operarios', 'nombre rol')
      .sort({ fecha: -1 });

    const filteredJobs = jobs.map(job => applyPdfRoleFilter(job, userRole));
    res.json(filteredJobs);
  } catch (error) {
    res.status(500).json({ 
      message: 'Error al obtener las órdenes de trabajo', 
      error: error.message 
    });
  }
};

// Obtener trabajos de un operario específico
const getJobsByOperator = async (req, res) => {
  try {
    const userRole = req.user?.rol || 'operario';
    const operatorId = req.params.operatorId;

    const operatorJobs = await Job.find({
      $or: [
        { operarios: operatorId },
        { operario: operatorId }
      ]
    })
      .populate('cliente', 'nombre telefono direccion notas')
      .populate('clienteFacturacion', 'nombre telefono direccion')
      .populate('clienteUbicacion', 'nombre telefono direccion')
      .populate('operario', 'nombre rol')
      .populate('operarios', 'nombre rol')
      .sort({ fecha: 1 });

    const filteredJobs = operatorJobs.map(job => applyPdfRoleFilter(job, userRole));
    res.json(filteredJobs);
  } catch (error) {
    res.status(500).json({ 
      message: 'Error al obtener los trabajos del operario', 
      error: error.message 
    });
  }
};

// Obtener un trabajo por ID
const getJobById = async (req, res) => {
  try {
    const userRole = req.user?.rol || 'operario';
    const job = await Job.findById(req.params.id)
      .populate('cliente')
      .populate('clienteFacturacion')
      .populate('clienteUbicacion')
      .populate('operario')
      .populate('operarios');

    if (!job) {
      return res.status(404).json({ message: 'Orden de trabajo no encontrada' });
    }

    const filteredJob = applyPdfRoleFilter(job, userRole);
    res.json(filteredJob);
  } catch (error) {
    res.status(500).json({ 
      message: 'Error al obtener la orden de trabajo', 
      error: error.message 
    });
  }
};

// Actualizar una orden de trabajo existente (estado, operarios, alertas, partidas, documentos)
const updateJob = async (req, res) => {
  try {
    const userRole = req.user?.rol || 'admin';
    const { 
      alertaMaterialTexto, 
      alertaOperarioNombre,
      nuevoDocumento, 
      nuevaPartida, 
      ...updateFields 
    } = req.body;

    let updateQuery = { $set: updateFields };

    // Si viene una nueva alerta de material solicitada por un operario
    if (alertaMaterialTexto) {
      updateQuery.$push = updateQuery.$push || {};
      updateQuery.$push.alertasMaterial = { 
        texto: alertaMaterialTexto, 
        fecha: new Date(), 
        atendida: false,
        operarioNombre: alertaOperarioNombre || 'Operario'
      };
    }

    // Si el admin sube un nuevo documento PDF
    if (nuevoDocumento && nuevoDocumento.url && nuevoDocumento.tipo && nuevoDocumento.nombre) {
      updateQuery.$push = updateQuery.$push || {};
      updateQuery.$push.documentos = nuevoDocumento;
    }

    // Si se añade una partida de presupuesto extra
    if (nuevaPartida && nuevaPartida.concepto) {
      updateQuery.$push = updateQuery.$push || {};
      updateQuery.$push.partidasPresupuesto = nuevaPartida;
    }

    const updatedJob = await Job.findByIdAndUpdate(
      req.params.id,
      updateQuery,
      { new: true, runValidators: true }
    )
      .populate('cliente')
      .populate('clienteFacturacion')
      .populate('clienteUbicacion')
      .populate('operario')
      .populate('operarios');

    if (!updatedJob) {
      return res.status(404).json({ message: 'Orden de trabajo no encontrada' });
    }

    const filteredJob = applyPdfRoleFilter(updatedJob, userRole);
    res.json(filteredJob);
  } catch (error) {
    res.status(400).json({ 
      message: 'Error al actualizar la orden de trabajo', 
      error: error.message 
    });
  }
};

// Crear una nueva orden de trabajo (POST) desde el formulario Frontend
const createJob = async (req, res) => {
  try {
    let nextId = req.body.id_trabajo;
    if (!nextId) {
      const lastJob = await Job.findOne().sort({ id_trabajo: -1 });
      nextId = lastJob ? lastJob.id_trabajo + 1 : 1001;
    }

    const newJob = new Job({
      ...req.body,
      id_trabajo: nextId
    });
    
    await newJob.save();
    
    res.status(201).json({ 
      message: 'Orden de trabajo creada con éxito', 
      job: newJob 
    });
  } catch (error) {
    console.error("Error interno al guardar el trabajo:", error);
    res.status(400).json({ 
      message: 'Error al crear la orden de trabajo', 
      error: error.message 
    });
  }
};

// Eliminar una orden de trabajo (DELETE)
const deleteJob = async (req, res) => {
  try {
    const deletedJob = await Job.findByIdAndDelete(req.params.id);
    if (!deletedJob) {
      return res.status(404).json({ message: 'Orden de trabajo no encontrada' });
    }
    res.json({ message: 'Orden de trabajo eliminada con éxito', job: deletedJob });
  } catch (error) {
    res.status(500).json({ 
      message: 'Error al eliminar la orden de trabajo', 
      error: error.message 
    });
  }
};

// Marcar una alerta de material como atendida/pendiente
const updateMaterialRequest = async (req, res) => {
  try {
    const { jobId, requestId } = req.params;
    const { atendida } = req.body;

    const updatedJob = await Job.findOneAndUpdate(
      { _id: jobId, "alertasMaterial._id": requestId },
      { $set: { "alertasMaterial.$.atendida": atendida } },
      { new: true }
    )
    .populate('cliente')
    .populate('clienteFacturacion')
    .populate('clienteUbicacion')
    .populate('operario')
    .populate('operarios');

    if (!updatedJob) return res.status(404).json({ message: 'Alerta u obra no encontrada' });
    res.json(updatedJob);
  } catch (error) {
    res.status(500).json({ message: 'Error al actualizar alerta', error: error.message });
  }
};

// Eliminar una alerta de material permanentemente
const deleteMaterialRequest = async (req, res) => {
  try {
    const { jobId, requestId } = req.params;
    const { texto } = req.query; // Fallback por texto para registros antiguos sin ID

    let updateQuery;
    if (requestId && requestId !== 'undefined') {
      updateQuery = { $pull: { alertasMaterial: { _id: requestId } } };
    } else if (texto) {
      updateQuery = { $pull: { alertasMaterial: { texto: texto } } };
    } else {
      return res.status(400).json({ message: 'Se requiere ID o texto de la alerta para eliminar.' });
    }

    const updatedJob = await Job.findByIdAndUpdate(
      jobId,
      updateQuery,
      { new: true }
    )
    .populate('cliente')
    .populate('clienteFacturacion')
    .populate('clienteUbicacion')
    .populate('operario')
    .populate('operarios');

    if (!updatedJob) return res.status(404).json({ message: 'Obra no encontrada' });
    res.json(updatedJob);
  } catch (error) {
    res.status(500).json({ message: 'Error al eliminar alerta', error: error.message });
  }
};

module.exports = {
  getJobs,
  getJobsByOperator,
  getJobById,
  updateJob,
  updateMaterialRequest,
  deleteMaterialRequest,
  createJob,
  deleteJob
};

