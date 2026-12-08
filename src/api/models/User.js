const mongoose = require('mongoose');

const UserSchema = new mongoose.Schema({
    nombre: {
        type: String,
        required: true,
        trim: true
    },
    dni: {
        type: String,
        trim: true,
        default: ''
    },
    email: {
        type: String,
        trim: true,
        default: ''
    },
    password: {
        type: String,
        required: true
    },
    rol: {
        type: String,
        enum: ['admin', 'operario'],
        default: 'operario'
    },
    activo: {
        type: Boolean,
        default: true,
        index: true
    },
    fechaBaja: {
        type: Date,
        default: null
    },
    horario: {
        tipoJornada: {
            type: String,
            enum: ['continua', 'partida'],
            default: 'continua'
        },
        tramos: {
            type: [
                {
                    inicio: { type: String, required: true, trim: true }, // Formato 'HH:MM'
                    fin: { type: String, required: true, trim: true }     // Formato 'HH:MM'
                }
            ],
            default: () => [{ inicio: '08:00', fin: '16:00' }]
        }
    }
}, {
    timestamps: true
});

module.exports = mongoose.model('User', UserSchema);