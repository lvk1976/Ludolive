# LVK Game – mise en route

Le dossier contient deux fichiers :

- **LudoLive.html** : l'application complète (console animateur, écran participants, vue joueur sur téléphone).
- **server.js** : le petit serveur de salle qui relie les téléphones à la console. Il n'a besoin d'aucune installation en plus de Node.js.

## 1. Sans serveur (préparation, buzzers physiques)

Ouvre `LudoLive.html` dans Chrome ou Edge. Tout marche : préparation des parties, quiz, découverte, blind test, buzzers physiques, double écran.

Pour tester les téléphones sans serveur : dans « Salle & buzzers », clique sur « Ouvrir un téléphone de test ». Chaque onglet ouvert ainsi se comporte comme le téléphone d'un joueur.

## 2. Avec le serveur (vrais téléphones, QR code)

1. Installe Node.js (version 18 ou plus récente) sur l'ordinateur de l'animateur : https://nodejs.org
2. Mets `server.js` et `LudoLive.html` dans le même dossier.
3. Dans ce dossier, lance : `node server.js`
4. Ouvre dans Chrome l'adresse affichée (par exemple `http://localhost:3000`) : c'est ta console animateur.
5. Le QR code apparaît dans « Salle & buzzers » et sur l'écran participants. Les joueurs le scannent avec un téléphone connecté **au même Wi-Fi** que l'ordinateur.

Autre port : `node server.js 8080`.

## Animer depuis un iPad ou un iPhone

1. Lance `node server.js` sur un ordinateur (il peut rester dans un coin).
2. Sur l'iPad ou l'iPhone de l'animateur, ouvre l'adresse affichée par le serveur (`http://192.168.x.x:3000`). Dans Safari, « Partager › Sur l'écran d'accueil » ajoute LVK Game comme une application.
3. Touche « Double écran » : l'appli affiche l'adresse du grand écran (avec un QR code). Ouvre-la sur l'appareil branché à la TV (ordinateur, box, Smart TV avec navigateur). Le grand écran suit l'iPad en direct.

## Déroulé conseillé d'une soirée (PC + écran HDMI)
1. Lance `node server.js`, ouvre LVK Game sur le PC, clique **Double écran** : le 2ᵉ écran affiche « Bienvenue ! » et le QR code.
2. Les invités scannent : leur prénom apparaît sur l'accueil. Ils restent connectés pour tous les jeux.
3. Choisis un jeu (Quiz, Blind test, Bingo, Découverte) puis **Lancer**.

## Quiz
13 thèmes de 200 questions environ, dont **Burger Quiz** (questions décalées). 12 questions tirées au hasard à chaque partie ; l'appli retient celles déjà jouées et ne les ressort qu'une fois le thème épuisé (bouton « Oublier les questions déjà jouées » dans la Bibliothèque).

## Blind test
Charge tes fichiers audio (« Artiste - Titre.mp3 ») : ils restent gardés dans le navigateur de ce PC. Réglage « Départ de l'extrait » (début, 15, 30 ou 45 s).

## Bingo musical
Cartes de 12 chansons, environ 20 à 24 morceaux joués. Trois gagnants successifs : une ligne, deux lignes, carton plein (points réglables).

## Découverte
Réponse sur le téléphone au choix : 4 choix, 6 choix, ou réponse écrite (3 essais, fautes de frappe tolérées, nom de famille accepté pour une personne).

## 3. Plus tard : en ligne

Le même `server.js` peut tourner chez un hébergeur Node.js (Render, Railway, Fly.io, un VPS…). Indique l'adresse publique avec la variable `PUBLIC_URL` (par exemple `PUBLIC_URL=https://jeux.mon-site.fr`) pour que le QR code pointe au bon endroit. Les téléphones pourront alors jouer depuis n'importe quel réseau.

Le serveur ne stocke rien : les questions, les équipes et les scores restent dans la console de l'animateur. Une base de données pourra s'ajouter ensuite sans changer l'application : tous les échanges passent par le protocole décrit en tête de `server.js`.
