# Spotify Boutons

Une page web avec des boutons : chacun lance une musique (ou une playlist/un album) sur ton Spotify.
Le bouton « ⏭ Suivante » passe au bouton suivant de la liste.

## Ce qu'il faut
- Un compte **Spotify Premium** (l'API ne permet pas de contrôler la lecture sans Premium).
- Spotify ouvert sur un appareil (téléphone, ordi, enceinte…).

## 1. Créer une app Spotify (une seule fois)
1. Va sur https://developer.spotify.com/dashboard et connecte-toi.
2. **Create app** :
   - Nom / description : ce que tu veux
   - **Redirect URI** : `http://127.0.0.1:8888/`
   - Coche **Web API**
3. Ouvre l'app → **Settings** → copie le **Client ID**.

## 2. Utiliser la page en ligne (GitHub Pages) — le plus simple
La page est accessible directement ici, sans rien installer :
**https://yatoohpro.github.io/spotify-boutons/**

Pour que ça marche :
1. Sur GitHub : **Settings → Pages** → *Source* : **Deploy from a branch** → branche **main**, dossier **/ (root)** → **Save**.
   (Avec un compte GitHub gratuit, le dépôt doit être **public** : *Settings → General → Danger Zone → Change visibility*.)
2. Sur le dashboard Spotify, dans ton app → **Settings → Edit**, ajoute la Redirect URI :
   `https://yatoohpro.github.io/spotify-boutons/` (avec le `/` à la fin) → **Save**.

## 2 bis. Ou lancer la page sur ton ordi
Dans le dossier `spotify-boutons` :

```bash
python3 -m http.server 8888 --bind 127.0.0.1
```

Puis ouvre **http://127.0.0.1:8888/** (avec `127.0.0.1`, pas `localhost`, sinon Spotify refuse la redirection).

## 3. Utilisation
1. Colle ton Client ID → « Se connecter à Spotify » → accepte.
2. Ajoute des boutons : dans Spotify, *Partager → Copier le lien* d'un titre, d'une playlist ou d'un album, puis colle-le.
3. Clique sur un bouton pour le lancer, ou sur « ⏭ Suivante » pour passer au suivant.

Les boutons sont gardés dans ton navigateur.

## Modifier les boutons de départ
Dans `index.html`, cherche `let buttons =` et change la liste :

```js
{ name: "Mon son", uri: "spotify:track:XXXXXXXX" },
```
