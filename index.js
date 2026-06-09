const express = require('express');
const session = require('express-session');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Middlewares pour intercepter les requêtes
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Configuration de la session utilisateur/admin
app.use(session({
    secret: 'ctva_yorick_secret_key',
    resave: false,
    saveUninitialized: true,
    cookie: { maxAge: 24 * 60 * 60 * 1000 }
}));

// Rendre le dossier public accessible
app.use(express.static(path.join(__dirname, 'public')));

const FILE_PATH = path.join(__dirname, 'donnees.json');

// Lecture sécurisée de la base JSON
function lireDonnees() {
    try {
        if (!fs.existsSync(FILE_PATH)) {
            const structureInitiale = { lignes: [], billets: [] };
            fs.writeFileSync(FILE_PATH, JSON.stringify(structureInitiale, null, 2), 'utf8');
            return structureInitiale;
        }
        const json = fs.readFileSync(FILE_PATH, 'utf8');
        return JSON.parse(json || '{"lignes":[],"billets":[]}');
    } catch (err) {
        console.error("Erreur de lecture du fichier JSON :", err);
        return { lignes: [], billets: [] };
    }
}

// Écriture sécurisée dans la base JSON
function ecrireDonnees(data) {
    try {
        fs.writeFileSync(FILE_PATH, JSON.stringify(data, null, 2), 'utf8');
    } catch (err) {
        console.error("Erreur d'écriture du fichier JSON :", err);
    }
}

// =========================================================================
//                         AUTHENTIFICATION ADMIN
// =========================================================================
app.post('/api/admin/login', (req, res) => {
    const { password } = req.body;
    if (password === 'admin123') {
        req.session.isAdmin = true;
        res.json({ success: true });
    } else {
        res.status(401).json({ error: 'Mot de passe incorrect' });
    }
});

// ROUTE DE DÉCONNEXION STRICTE (Suppression de session et cookie)
app.get('/api/admin/logout', (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            return res.status(500).json({ error: "Impossible de fermer la session" });
        }
        res.clearCookie('connect.sid'); // Supprime le cookie d'identification sur le navigateur
        return res.json({ success: true });
    });
});

// ROUTE DE VÉRIFICATION AVEC ANTI-CACHE POUR SÉCURISER LE BOUTON PRÉCÉDENT
app.get('/api/admin/check', (req, res) => {
    // Force le navigateur à ignorer son cache historique
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    
    if (req.session && req.session.isAdmin) {
        res.json({ isAdmin: true });
    } else {
        res.json({ isAdmin: false });
    }
});

function verifierAdmin(req, res, next) {
    if (req.session && req.session.isAdmin) {
        next();
    } else {
        res.status(403).json({ error: 'Accès refusé.' });
    }
}

// =========================================================================
//                         API DES LIGNES DE VOYAGE
// =========================================================================
app.get('/api/lignes', (req, res) => {
    const data = lireDonnees();
    res.json(data.lignes || []);
});

app.post('/api/lignes', verifierAdmin, (req, res) => {
    const { destination, date, places } = req.body;
    if (!destination || !date || !places) {
        return res.status(400).json({ error: "Tous les champs sont obligatoires." });
    }

    const grillePrixMada = {
        "Antananarivo - Toamasina": 50000,
        "Antananarivo - Mahajanga": 60000,
        "Antananarivo - Fianarantsoa": 70000,
        "Antananarivo - Toliara": 80000
    };

    const tarif = grillePrixMada[destination] || 30000;
    const data = lireDonnees();

    const nouvelleLigne = {
        id: "LIGNE-" + Date.now(),
        destination,
        date,
        heure: "14:30", // Heure fixe imposée par la CTVA
        tarif,
        placesTotales: parseInt(places),
        placesDisponibles: parseInt(places)
    };

    data.lignes.push(nouvelleLigne);
    ecrireDonnees(data);
    res.status(201).json(nouvelleLigne);
});

app.delete('/api/lignes/:id', verifierAdmin, (req, res) => {
    const id = req.params.id;
    const data = lireDonnees();
    data.lignes = data.lignes.filter(l => l.id !== id);
    data.billets = data.billets.filter(b => b.ligneId !== id);
    ecrireDonnees(data);
    res.json({ success: true });
});

// =========================================================================
//                        API DES BILLETS & RÉSERVATIONS
// =========================================================================
app.get('/api/billets', (req, res) => {
    const data = lireDonnees();
    res.json(data.billets || []);
});

app.post('/api/reservations', (req, res) => {
    const { ligneId, passager, sieges } = req.body;
    if (!ligneId || !passager || !sieges || !Array.isArray(sieges) || sieges.length === 0) {
        return res.status(400).json({ error: "Données de réservation incomplètes." });
    }

    const data = lireDonnees();
    const ligne = data.lignes.find(l => l.id === ligneId);

    if (!ligne) return res.status(404).json({ error: "Ligne introuvable." });
    if (ligne.placesDisponibles < sieges.length) return res.status(400).json({ error: "Plus assez de places." });

    const siegesOccupes = data.billets.filter(b => b.ligneId === ligneId).map(b => b.siege);
    const suiviConflit = sieges.some(s => siegesOccupes.includes(s));
    if (suiviConflit) return res.status(400).json({ error: "Un siège sélectionné est déjà vendu." });

    sieges.forEach(siege => {
        const codeBillet = "BILT-" + Math.floor(100000 + Math.random() * 900000);
        data.billets.push({
            numero: codeBillet,
            ligneId: ligne.id,
            passager: passager,
            axe: ligne.destination,
            date: ligne.date,
            heure: ligne.heure,
            tarif: ligne.tarif,
            siege: siege,
            statut: "Confirmé"
        });
    });

    ligne.placesDisponibles -= sieges.length;
    ecrireDonnees(data);
    res.json({ success: true });
});

app.delete('/api/reservations/:numero', (req, res) => {
    const numeroBillet = req.params.numero;
    const data = lireDonnees();
    
    const indexBillet = data.billets.findIndex(b => b.numero === numeroBillet);
    if (indexBillet === -1) {
        return res.status(404).json({ error: "Billet introuvable." });
    }

    const billet = data.billets[indexBillet];
    const ligne = data.lignes.find(l => l.id === billet.ligneId);
    
    if (ligne && ligne.placesDisponibles < ligne.placesTotales) {
        ligne.placesDisponibles += 1;
    }

    data.billets.splice(indexBillet, 1);
    ecrireDonnees(data);
    res.json({ success: true });
});

// Routage d'accueil par défaut
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
    console.log(`\n========================================================`);
    console.log(`[CTVA YORICK] Serveur opérationnel !`);
    console.log(` Accès direct : http://localhost:${PORT}`);
    console.log(`========================================================\n`);
});