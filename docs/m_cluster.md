# M Kombi

Tacho und Drehzahlmesser im Stil der BMW-M-Modelle für den iDrive 7 (MGU), selbst nachgezeichnet nach Formen,
Farben und Anordnung des Vorbilds und **genau über BMWs eigenen Bögen eingepasst**. Alles andere bleibt durchsichtig:
Digitaltempo mit km/h, Gang, Tank, Öltemperatur, Reichweite, Uhrzeit, Außentemperatur, Fahrzeugbild, Fahrmodus und
Check-Control zeigt BMW selbst.
Kein BMW-Logo, keine M-Streifen, kein Bild aus dem Netz: Konturen, Skalen, die eckige Ziffernschrift
(`apps/m_cluster/mfont.js`) und die Symbole sind eigene Zeichnungen.

<p align="center">
  <img src="screens/m_cluster.png" alt="M Kombi im Stand" width="100%">
  <img src="screens/m_cluster_drive.png" alt="M Kombi in Fahrt: 128 km/h, 3900 U/min" width="100%">
</p>

<sub>PC-Vorschau (`node kit/tools/m_cluster_preview.js`, Kit-Zeichenbefehle). Schwarz ist hier nur der Hintergrund
der Vorschau: im Kombi ist alles außerhalb der beiden Instrumente durchsichtig, dort sieht man BMWs Inhalt.</sub>

## Einpassung auf BMWs Bögen (Stand 2.12.2026)

Die Formen stammen aus einem Nachtfoto (`apps/m_cluster/meas.js`: Kontur je Grad, Doppellinie, Unterkante, Lage jedes
großen Teilstrichs, Mitte jeder Skalenziffer, Zeigerlängen, Band- und Glühprofile). Version 1.0 hatte sie 1:1 als
Kombi-Pixel genommen und lag damit **zu klein** in BMWs Bögen (im Foto aus dem Auto sah man BMWs Rahmen, Tank und Öl
außen um die App herum).

Neu vermessen aus dem Foto im Auto, in dem beide zu sehen waren: eine Homographie über 21 Skalenziffern der App
(Restfehler unter 1 px) bildet das Foto auf die Kombi-Fläche ab; darin liegen BMWs eigene Rahmen. Ergebnis:
BMWs Instrumente haben **dieselbe Form, 16 % größer**, und liegen **spiegelgleich zur Displaymitte** (x 960).
Nach der Einpassung liegt die Kontur der App im Mittel 1,2 px neben BMWs Rahmen (`geometry.place`, geprüft im
Kurztest an 24 Rahmenpunkten aus dem Foto).

Für den Feinschliff im Auto gibt es drei Einstellungen: **Größe** (Standard 116 %), **Lage seitlich** (px, + nach
außen, beide Seiten spiegelgleich) und **Lage senkrecht** (px, + nach unten). Das Foto war schräg aufgenommen; ein bis
zwei Pixel Abweichung sind möglich.

## Was die App zeigt

- links den sechseckig angeschnittenen Tachobogen 0–330 km/h, rechts den Drehzahlbogen 0–8 (×1000 U/min) mit
  gelb/rotem Bereich oben, beide mit weißer Doppelkontur, Kerben und auslaufenden Streifen an den großen Strichen
- rote Zeiger mit hellem Kern und Lichthof, ein glänzend graues Band von 0 bis zum Zeiger; im Stand ein rotes
  Punktraster-Glühen um die Zeiger (ab etwa 2 km/h blendet es aus)
- Digitaltempo mit km/h und Gang zeichnet die App **nicht**: an diesen Stellen lässt sie ein Fenster frei
  (`geometry.HOLES`), dort scheint BMWs eigene Anzeige durch
- auf dem Bildschirm des Head Units dieselbe Ansicht verkleinert, mit einer Statuszeile (zeigt das Kombi gerade die
  M-Anzeige, und wenn nicht, warum), dazu **Kombi an/aus** und **Testbild 10 s**

Innen sind die Instrumente deckend schwarz, damit BMWs eigene Skala und Nadel darunter nicht doppelt zu sehen sind;
ausgenommen sind nur die beiden Fenster für BMWs Digitaltempo und Gang.

## Kann eine App das Kombi überhaupt bespielen? (geklärt vor dem Bau)

Ja, über das Store-Werkzeug **Cluster-Renderer** (`cluster-render`, robertnisipeanu/idrive-apps,
`native/cluster-render`; dasselbe, das „Maps on cluster“, Redlines HUD und Side View benutzen). Auf dem iDrive 7
bietet es die Fläche **`panel`**: 1920 × 720, „das ganze Kombi, über den Rundinstrumenten“ (Slot 0x203). Die App
braucht Version **0.8.19** (Cut-outs, Textebenen). Das Werkzeug wird **separat installiert**; fehlt es oder ist es zu
alt, sagt die Statuszeile der App das.

- Die Ebenen der App liegen **über** BMWs Rundinstrumenten; wo sie durchsichtig ist, sieht man BMWs Inhalt.
- **Warnungen:** Während einer Warnung oder bei offener Tür sperrt das Kombi selbst Gruppen von Slots.
- **Cut-outs** sind Fenster durch alle Ebenen des Renderers (auch anderer Apps).
- Verborgen gibt der Renderer die Fläche nach rund 3 s frei, BMWs Anzeige ist wieder vollständig da.
- Auf dem iDrive 8 gibt es `panel` nicht; die App ist darum nur für den iDrive 7 (`mguHmi: ID7`).

## Sicherheit: was nie verdeckt wird

Fest eingebaut, nicht abschaltbar:

1. **Nur innerhalb von BMWs Bögen.** Die App zeichnet nur Tacho und Drehzahlmesser, genau dort, wo BMW selbst seine
   Instrumente zeichnet. Kontrollleuchten liegen bei BMW außen neben den Bögen (im Foto die Parkbremse rechts bei
   x 1842–1903).
2. **Freie Zonen mit Cut-outs:** links x 0–79, rechts x 1841–1920 (Kontrollleuchten) und die ganze Mitte x 840–1080
   (Check-Control, Fahrzeugbild, Hinweise). Dort zeichnet die App nie, auch nicht mit Feinjustage (die Ebenen werden
   an den Zonen beschnitten), und die Cut-outs halten auch Ebenen anderer Apps fern.
3. **Neue Check-Control-Meldung → zurücktreten.** Erscheint in `CheckControlMaster.basicList` eine neue aktive
   Meldung (auch beim Start), gibt die App das Kombi für 30 s (einstellbar 10–120 s) ganz an BMW zurück.
4. **Nur echte Daten im Kombi.** Demo-Daten nur auf dem Bildschirm des Head Units. Ohne Daten, bei ausgeschaltetem
   Auto oder wenn bei laufendem Motor 2,5 s keine Drehzahl mehr kommt, tritt die App zurück.

**Was verdeckt ist:** was BMW innerhalb der beiden Instrumente außerhalb der Fenster zeichnet (Nadeln, Skalen und,
falls BMW sie dort zeigt, Assistenz-Anzeigen wie ACC-Wunschtempo oder Tempolimit). **Testbild 10 s** macht die
ganze Fläche der App 10 s lang schwarz, so dass man im Stand sieht, was sie abdeckt.

## Flüssig, ohne Ruckeln

- Das Auto meldet Drehzahl und Tempo nur 10–20× je Sekunde. Je Meldung schickt die App **eine Animation** je Zeiger
  an den Renderer des Kombis (von der jetzigen Stelle zum neuen Wert, so lang wie der Abstand der Meldungen); der
  Renderer spielt sie mit seiner eigenen Bildrate ab.
- Einmal beim Anlegen vorberechnet (`fields.js`), eingepasst und in Bildschirmauflösung: je Seite statische Zeichnung,
  Band in voller Länge und Glühen in Ruhestellung als Graustufen-Texturen (je 760 × 705 Byte). Der Shader
  (`shader.js`) gibt je Bildpunkt nur das Band bis zum Zeiger frei, zeichnet den Zeiger und blendet das Glühen ein.
- Der rote Drehzahlbereich ist eine kleine Bildebene; Texte schickt die App keine.
- Fallback „Zeigerbewegung: Direkt“: setzt die Zeiger je Meldung ohne Animation.

## Einstellungen

| Einstellung | Standard | |
|---|---|---|
| M-Anzeige im Kombi | Immer | Immer (wenn Daten kommen) / Nur im Sport-Modus / Aus |
| Drehzahlskala bis | 8 | 6, 7, 8 (×1000 U/min) |
| Roter Bereich ab | 7 | 4,5 … 7,5; gelb 250 U/min davor |
| Bei Check-Control zurücktreten für | 30 s | 10–120 s |
| Hintergrund außerhalb der Instrumente | durchsichtig | oder schwarz |
| Größe (Einpassung) | 116 % | 110–122 % |
| Lage seitlich / senkrecht | 0 / 0 px | ±12 px (seitlich + = nach außen, senkrecht + = nach unten) |
| Zeigerbewegung | flüssig | oder direkt |
| Demo auf diesem Bildschirm | Auto | nur der Bildschirm des Head Units, nie das Kombi |

## Signale

Drehzahl `CDS.statusEngineSpeed2` (×0,25), Tempo `Vehicle2.statusCarSpeed2` (×0,015625), Fahrzeugzustand `VehicleCondition`, Sport-Modus
`FES.statusFESVehicleDynamicSwitchHMI`, Check-Control `CheckControlMaster.basicList`.

## Im Auto noch ungetestet

Am PC geprüft: Geometrie und Einpassung (gegen BMWs Rahmen aus dem Foto), Schrift, Texturen, Shader-Text, alle
Befehle an den Cluster-Renderer (gegen eine Attrappe seines Clients), die Sicherheitsregeln, Node 8, der Shader per
WebGL im Browser. **Nicht** geprüft, weil es nur im Auto geht:

- ob die Einpassung im Auto auf den Pixel sitzt (das Foto war schräg; dafür die Feinjustage);
- ob der Shader auf der GPU des Kombis kompiliert und schnell genug ist (zwei Effektebenen über je 760 × 705 px);
- wie flüssig die Animationen wirken;
- ob die Fenster BMWs Digitaltempo und Gang ganz freigeben (Lage aus der Vermessung, nicht im Auto gesehen);
- ob alle Kontrollleuchten außerhalb der Bögen liegen (gesehen nur die Parkbremse rechts) und Check-Control in der
  Mitte frei bleibt;
- ob `CheckControlMaster.basicList` im G42 neue Meldungen so meldet wie in DTC Scanner gesehen;
- die Prüfung „Drehzahl kommt nicht mehr“ (könnte bei sehr ruhigem Leerlauf fälschlich zurücktreten).

Erster Test im Stand: App öffnen, Statuszeile lesen, schauen, ob die Bögen genau auf BMWs Rahmen liegen (sonst
Größe / Lage nachstellen), **Testbild 10 s** drücken; dann eine Tür öffnen (Check-Control) und prüfen, dass BMWs
Meldung zu sehen ist.

## Für Entwickler

| Datei | Inhalt |
|---|---|
| `apps/m_cluster/meas.js` | Messwerte aus dem Nachtfoto (Zeichenkoordinaten) |
| `apps/m_cluster/geometry.js` | Kontur, Skala entlang der Kontur, Positionen, Einpassung auf BMWs Bögen (`place`), freie Zonen |
| `apps/m_cluster/art.js` | statische Teile: Graustufen-Masken fürs Kombi, farbige Ebene für Bildschirm und Vorschau |
| `apps/m_cluster/view.js` | bewegte Teile mit Kit-Befehlen (Bildschirm des Head Units, PC-Vorschau) |
| `apps/m_cluster/fields.js` | vorberechnete Texturen und kleine Bilder fürs Kombi |
| `apps/m_cluster/shader.js` | Fragment-Shader je Seite, Uniforms, WebGL-Prüfseite |
| `apps/m_cluster/mfont.js` | eigene eckige Ziffernschrift der Skalen |
| `apps/m_cluster/glow.js` | Formel des Punktraster-Glühens (gleich für Vorschau und Shader) |
| `apps/m_cluster/cluster.js` | Anbindung an den Cluster-Renderer: Ebenen, Animationen, Texte, Cut-outs, Status |
| `apps/m_cluster/main.js` | Signale, Sicherheitsregeln, Bildschirm |
| `kit/tools/test_m_cluster.js` | Kurztest (unter 2 s, auch in `test_quick.js`) |
| `kit/tools/m_cluster_sim.js` | Test-Simulator am PC: Regler für Tempo, Drehzahl, Größe und Lage, abspielbare Testfahrt (`node kit/tools/m_cluster_sim.js`, dann http://localhost:8792) |
| `kit/tools/m_cluster_preview.js` | PC-Vorschau als PNG (`--drive`, `--cid`, `--zones`, `--fitScale/--fitX/--fitY`), `--webgl x.html` führt die echten Shader im Browser aus |
