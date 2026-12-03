# M Kombi

Tacho und Drehzahlmesser im Stil der BMW-M-Modelle für den iDrive 7 (MGU), selbst nachgezeichnet nach Formen,
Farben und Anordnung des Vorbilds und **genau über BMWs eigenen Bögen eingepasst**. Alles andere bleibt durchsichtig:
Digitaltempo mit km/h, Gang, Tank, Öltemperatur, Reichweite, Uhrzeit, Außentemperatur, Fahrzeugbild, Fahrmodus und
Check-Control zeigt BMW selbst.
Konturen, Skalen, die eckige Ziffernschrift (`apps/m_cluster/mfont.js`) und die Symbole sind eigene Zeichnungen.
Einzige Ausnahme ist das Emblem: das Bild `apps/m_cluster/emblem.png` ist austauschbar. Wer dort ein BMW- oder
M-Logo ablegt, verwendet eine Marke von BMW; das ist nur für den privaten Gebrauch gedacht und gehört nicht in ein
öffentliches Repository oder eine veröffentlichte App.

Die M-Anzeige kommt **standardmäßig nur im Fahrmodus Sport Individual** ins Kombi. In den anderen Modi bleibt
BMWs eigene Anzeige; welche Modi es sein sollen, ist einstellbar (siehe [Wann die M-Anzeige kommt](#wann-die-m-anzeige-kommt-fahrmodi)).

Die **Drehzahlskala passt sich dem Auto an**: Die App erkennt Diesel oder Benziner und zeichnet beim Diesel
0–6 mit Rot ab 5000 U/min, beim Benziner 0–8 mit Rot ab 7000 U/min. Beides lässt sich in den Einstellungen
festlegen.

<p align="center">
  <img src="screens/m_cluster.png" alt="M Kombi im Stand" width="100%">
  <img src="screens/m_cluster_drive.png" alt="M Kombi in Fahrt: 128 km/h, 3900 U/min" width="100%">
  <img src="screens/m_cluster_diesel.png" alt="M Kombi im Diesel: Skala bis 6, rot ab 5" width="100%">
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

## Wann die M-Anzeige kommt (Fahrmodi)

Einstellung **M-Anzeige im Kombi**:

| Auswahl | Wann |
|---|---|
| Nur in Sport Individual | Standard |
| In allen Sport-Modi | Sport, Sport Individual, Sport Plus |
| Eigene Auswahl der Fahrmodi | Häkchen unter „Fahrmodi auswählen“: Comfort/Adaptiv, Eco Pro, Sport, Sport Individual, Sport Plus |
| Immer | in jedem Fahrmodus, auch wenn das Auto keinen meldet |
| Aus | nie (BMW-Anzeige) |

Der neue Standard gilt einmal auch für Autos, in denen die App schon mit „Immer“ lief (`"reset": 1` in `app.json`);
danach bleibt, was eingestellt wird. **Kombi an/aus** auf dem Bildschirm schaltet aus und stellt beim Einschalten die
vorige Auswahl wieder her.

Den Fahrmodus liest die App aus `FES.statusFESVehicleDynamicSwitchHMI` (`actualValueModeDrivingExperience`,
`apps/m_cluster/modes.js`):

- Kommt er als **Name**, z. B. `SPORT_INDIVIDUAL`, `SPORT_PLUS` oder `ECO_PRO`, wird er direkt erkannt.
- Kommt er als **Zahl**, sind nur die Gruppen bekannt: 1–3, 15, 16, 23, 28 Sport; 4–6, 10, 17–22 Comfort; 7–9 Eco
  Pro. Welche Zahl Sport Individual ist, ist nirgends veröffentlicht.
- **Fahrmodus anlernen:** Im Modus Sport Individual den Knopf „Fahrmodus anlernen (Sport Individual)“ drücken
  (auch ganz unten in den Einstellungen). Die App merkt sich den jetzigen Wert in `drivemodes.json` im Datenordner.
  Nochmal drücken vergisst ihn wieder.
- Ist der Modus unbekannt oder noch nicht gemeldet, kommt die M-Anzeige nur bei „Immer“. Die Karte **Fahrmodus** auf
  dem Bildschirm zeigt den Wert, den das Auto meldet.

## Der Bildschirm im Head Unit

<p align="center">
  <img src="screens/m_cluster_cid.png" alt="Bildschirm der App im Head Unit" width="100%">
</p>

- **Kopfzeile:** M-Streifen, Name und Version; rechts der Status: „Im Kombi aktiv“ (grün), „Bereit“ (gelb: die App
  wartet, etwa auf den Fahrmodus), „Aus“ oder „Fehler“; dazu „DEMO“, solange Demo-Daten laufen (nie im Kombi).
- **Vorschau:** das Kombi verkleinert, mit denselben Teilen wie im Kombi. Innen stehen Tempo und Drehzahl als Zahl;
  die gibt es nur hier, im Kombi zeigt BMW dort seine eigene Anzeige.
- **Karten:**
  - **Fahrmodus:** was das Auto meldet, mit dem Rohwert; „angelernt“, wenn die Zahl angelernt ist.
  - **M-Anzeige im Kombi:** die Fahrmodi als Chips. Blau ist gewählt, der Strich darunter markiert den jetzigen Modus.
    Antippen schaltet einen Modus um (Touchscreen).
  - **Drehzahlskala:** bis, rot ab und der Motor.
  - **Kombi:** ob es die M-Anzeige zeigt, und wenn nicht, warum.
- **Knöpfe:** Kombi an/aus, Testbild 10 s, Fahrmodus anlernen, Einstellungen.
- Die Einstellungen sind in Gruppen geordnet: Fahrmodi auswählen, Drehzahlskala, Einpassung auf BMWs Bögen,
  Erweitert.

Das App-Symbol (`apps/m_cluster/icon.png`, 140 × 140) ist eine eigene Zeichnung im Stil der anderen App-Symbole:
weißer sechseckiger Drehzahlbogen mit rotem Ende, Teilstriche, rote Nadel mit Nabe, darunter drei Streifen in
Hellblau, Blau und Rot. Es entsteht mit `node kit/tools/m_cluster_icon.js`.

## Layout nach dem G42-Kombi mit M-Skala (Stand 3.12.2026)

Vorlage ist ein Foto des originalen G42-Kombis mit M-Skala. Die Messskripte waren einmalige Hilfen und liegen nicht
im Repository; die Ergebnisse stehen in `meas.js`. So wurde gemessen:

- Eine Homographie entzerrt das Foto. Eine ICP-Einpassung legt seinen Ring auf unsere Kontur, mit 1,1 px
  Restfehler: Die Form ist dieselbe.
- Die Lage der großen Teilstriche wurde entlang von Parallelen 5–10 px innerhalb der Innenlinie gemessen. Sie
  weicht bis zu 3° von der alten Nachtfoto-Messung ab.
- Die Mitte jeder Skalenziffer wurde aus der Fläche der hellen Pixel bestimmt. Die Ziffern liegen beim G42 etwa
  3 px tiefer; „330“ steht weiter innen, damit es „300“ nicht berührt.

Übernommen sind:

- **Teilstriche und Ziffern** an den gemessenen Stellen (`meas.js KNOTS`, `LABELS`).
- **Graue Linien** von der Kerbe jedes großen Strichs bis kurz vor die Ziffer (ohne „0“).
- Das **dunkelgraue Schattenband** innen an der Kontur. Es läuft unten zum Skalenanfang und oben zum Skalenende
  hin aus.
- Die Einheiten **km/h** und **1/min x1000** an den gemessenen Stellen.

Bei den Skalen 5, 6 und 7 (Diesel) stehen die Ziffern an derselben Stelle wie beim G42-Benziner. Dazwischen werden
sie entlang des Bogens verteilt. Die oberste Ziffer steht immer an der Stelle der „8“, und darauf sitzt das Emblem.

## Drehzahlskala je Auto

Die Skala richtet sich nach dem Motor:

- Mit „Motor: Automatisch erkennen“ liest die App `typeEngine` aus `Vehicle2.statusVehiclePartType` (gemeinsamer
  Baustein `kit/runtime/engine.js`).
- **Diesel** ergibt eine Skala bis 6 mit Rot ab 5000 U/min. **Benziner, Elektro und Hybrid** ergeben eine Skala
  bis 8 mit Rot ab 7000 U/min. Gelb ist jeweils 250 U/min davor.
- Der zuletzt erkannte Motor wird in `engine.json` im Datenordner der App gemerkt, damit schon die ersten Bilder
  nach dem Start stimmen. Ist noch nichts bekannt, gilt Benziner.
- **Roter Bereich ab** und **Drehzahlskala bis** lassen sich einzeln festlegen; „Auto“ heißt, sie folgen dem
  Motor. Ist nur der rote Bereich festgelegt, ergibt sich die Skala daraus: rot ab plus 800 U/min, aufgerundet auf
  volle 1000. So wird aus Rot ab 5500 eine Skala bis 7.
- Der rote Bereich endet immer mindestens 250 U/min vor dem Skalenende.
- Ändert sich die Skala, legt die App die Ebenen im Kombi neu an; das passiert nur beim Wechsel, nicht je Bild.
- Auf dem Bildschirm des Head Units steht unten, was gilt, zum Beispiel „Drehzahlskala bis 6000 U/min, rot ab
  5000 U/min – Diesel erkannt“.

## Was die App zeigt

- links den sechseckig angeschnittenen Tachobogen 0–330 km/h, rechts den Drehzahlbogen 0–5 … 0–8 (×1000 U/min, je
  nach Motor) mit gelb/rotem Bereich oben, beide mit weißer Doppelkontur, Schattenband, Kerben und grauen Linien zu
  den Ziffern
- rote Zeiger mit hellem Kern und Lichthof, ein glänzend graues Band von 0 bis zum Zeiger; im Stand ein rotes
  Punktraster-Glühen um die Zeiger (ab etwa 2 km/h blendet es aus)
- Digitaltempo mit km/h und Gang zeichnet die App **nicht**: die ganze Innenfläche der Instrumente ist
  durchsichtig, dort scheint BMWs eigene Anzeige durch
- ein **Emblem**: das Bild `apps/m_cluster/emblem.png`, 1:1 **oben in der Mitte**, dort, wo die M-Modelle ihr
  Modell-Logo zeigen: waagrecht mittig, senkrecht auf der Höhe der obersten Drehzahlziffer (der sichtbare Teil
  des Bildes wird gemittelt, nicht der durchsichtige Rand; mit dem jetzigen Bild y 65–135). Es folgt der senkrechten
  Feinjustage und lässt sich ausschalten. Das Bild ist austauschbar (PNG, 8 Bit RGBA oder RGB, ohne Interlace,
  durchsichtiger Hintergrund, höchstens 232 × 120 px); eine Vorlage (kursives „N“ in Rot/Bernstein) erzeugt
  `node kit/tools/m_cluster_emblem.js`
- auf dem Bildschirm des Head Units dieselbe Ansicht verkleinert, mit Kopfzeile, Status und Karten (siehe
  [Der Bildschirm im Head Unit](#der-bildschirm-im-head-unit))

Deckend schwarz ist nur der **Ring** mit Kontur, Skala, Ziffern und Zeigern (bis 14 px in die Fläche hinein, weil die
Ziffer 0 und die Drehzahl-Zeigerspitze knapp hineinragen): dort sollen BMWs gleiche Skala und Nadel darunter nicht
doppelt zu sehen sein. Die Fläche innen und die Bereiche hinter dem Skalenende zur Mitte hin sind durchsichtig.
Das rote Glühen im Stand zeichnet die App weiter selbst (falls BMW darunter auch eines zeigt, liegen beide an
derselben Stelle).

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
2. **Freie Zonen mit Cut-outs:** links x 0–79, rechts x 1841–1920 (Kontrollleuchten) und die Mitte x 840–1080
   (Check-Control, Fahrzeugbild, Hinweise). Dort zeichnet die App nie, auch nicht mit Feinjustage (die Ebenen werden
   an den Zonen beschnitten), und die Cut-outs halten auch Ebenen anderer Apps fern. **Ausnahme Emblem:** ist es an,
   beginnt die freie Mitte erst 4 px unter dem Emblem (mit dem jetzigen Bild: ab y 139); darüber zeichnet die App in der Mitte nur
   das Emblem. Mit „Emblem: Aus“ ist die Mitte wieder über die ganze Höhe frei.
3. **Neue Check-Control-Meldung → zurücktreten.** Erscheint in `CheckControlMaster.basicList` eine neue aktive
   Meldung (auch beim Start), gibt die App das Kombi für 30 s (einstellbar 10–120 s) ganz an BMW zurück.
4. **Nur echte Daten im Kombi.** Demo-Daten nur auf dem Bildschirm des Head Units. Ohne Daten, bei ausgeschaltetem
   Auto oder wenn bei laufendem Motor 2,5 s keine Drehzahl mehr kommt, tritt die App zurück.

**Was verdeckt ist:** nur was BMW im Ring der beiden Instrumente zeichnet (Nadel, Skala, Ziffern; falls BMW dort
Markierungen wie ein ACC-Wunschtempo zeigt, auch diese). **Testbild 10 s** macht die
ganze Fläche der App 10 s lang schwarz, so dass man im Stand sieht, was sie abdeckt.

## Flüssig, ohne Ruckeln

- Das Auto meldet Drehzahl und Tempo nur 10–20× je Sekunde. Je Meldung schickt die App **eine Animation** je Zeiger
  an den Renderer des Kombis (von der jetzigen Stelle zum neuen Wert, so lang wie der Abstand der Meldungen); der
  Renderer spielt sie mit seiner eigenen Bildrate ab.
- Einmal beim Anlegen vorberechnet (`fields.js`), eingepasst und in Bildschirmauflösung: je Seite statische Zeichnung,
  Band in voller Länge und Glühen in Ruhestellung als Graustufen-Texturen (je 760 × 705 Byte). Der Shader
  (`shader.js`) gibt je Bildpunkt nur das Band bis zum Zeiger frei, zeichnet den Zeiger und blendet das Glühen ein.
- Der rote Drehzahlbereich und das Emblem sind kleine Bildebenen (einmal hochgeladen); Texte schickt die App keine.
- Fallback „Zeigerbewegung: Direkt“: setzt die Zeiger je Meldung ohne Animation.

## Einstellungen

| Einstellung | Standard | |
|---|---|---|
| M-Anzeige im Kombi | Nur in Sport Individual | In allen Sport-Modi / Eigene Auswahl der Fahrmodi / Immer / Aus |
| Fahrmodi auswählen (bei eigener Auswahl) | Sport, Sport Individual, Sport Plus | Häkchen je Modus, auch Comfort/Adaptiv und Eco Pro |
| Drehzahlskala → Motor | Automatisch erkennen | oder Diesel / Benziner fest |
| Drehzahlskala bis | Auto | Auto (nach Motor bzw. rotem Bereich), 5, 6, 7, 8 (×1000 U/min) |
| Roter Bereich ab | Auto | Auto (Diesel 5000, Benziner 7000), 4 … 7,5; gelb 250 U/min davor |
| Bei Check-Control zurücktreten für | 30 s | 10–120 s |
| Hintergrund außerhalb der Instrumente | durchsichtig | oder schwarz |
| Emblem oben in der Mitte | an | oder aus (dann ist die Mitte wieder ganz frei) |
| Größe (Einpassung) | 116 % | 110–122 % |
| Lage seitlich / senkrecht | 0 / 0 px | ±12 px (seitlich + = nach außen, senkrecht + = nach unten) |
| Zeigerbewegung | flüssig | oder direkt |
| Demo auf diesem Bildschirm | Auto | nur der Bildschirm des Head Units, nie das Kombi |

## Signale

Drehzahl `CDS.statusEngineSpeed2` (×0,25), Tempo `Vehicle2.statusCarSpeed2` (×0,015625), Fahrzeugzustand `VehicleCondition`, Fahrmodus
`FES.statusFESVehicleDynamicSwitchHMI`, Check-Control `CheckControlMaster.basicList`, Motorart
`Vehicle2.statusVehiclePartType` (`typeEngine`).

## Im Auto noch ungetestet

Am PC geprüft: Geometrie und Einpassung (gegen BMWs Rahmen aus dem Foto), Schrift, Texturen, Shader-Text, alle
Befehle an den Cluster-Renderer (gegen eine Attrappe seines Clients), die Sicherheitsregeln, Node 8, der Shader per
WebGL im Browser. **Nicht** geprüft, weil es nur im Auto geht:

- ob die Einpassung im Auto auf den Pixel sitzt (das Foto war schräg; dafür die Feinjustage);
- ob der Shader auf der GPU des Kombis kompiliert und schnell genug ist (zwei Effektebenen über je 760 × 705 px);
- wie flüssig die Animationen wirken;
- ob BMWs Nadel innen nicht doch ein Stück aus dem Ring herausragt (Zeigerlänge aus dem Nachtfoto);
- wie der G42 den Fahrmodus meldet (Name oder Zahl) und ob Sport Individual am Namen erkannt wird; sonst einmal
  anlernen. Bis das klappt, zeigt der Standard „Nur in Sport Individual“ die M-Anzeige nicht (dann „Immer“ wählen);
- ob die Chips auf dem Touchscreen des Head Units antippbar sind (sonst über die Einstellungen);
- ob `Vehicle2.statusVehiclePartType` im G42 den Diesel als `typeEngine` meldet (bis dahin: „Motor: Diesel“ fest
  einstellen); wie die Diesel-Skala bis 6 im Kombi wirkt;
- ob das neue Layout (Ziffern, graue Linien, Schattenband nach dem G42-Foto) im Auto genau auf BMWs Skala liegt;
- wie das Emblem im Kombi wirkt und ob BMW im G42 oben in der Mitte (y 65–135) etwas zeigt, das es verdeckt
  (Check-Control-Symbole, Fahrerassistenz); bei einer neuen Check-Control-Meldung tritt die App samt Emblem zurück;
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
| `apps/m_cluster/meas.js` | Messwerte aus dem Nachtfoto und dem G42-Foto (Zeichenkoordinaten) |
| `apps/m_cluster/geometry.js` | Kontur, Skala entlang der Kontur, Ziffernlagen je Skala (`labels`), Einpassung auf BMWs Bögen (`place`), freie Zonen |
| `apps/m_cluster/art.js` | statische Teile: Graustufen-Masken fürs Kombi, farbige Ebene für Bildschirm und Vorschau |
| `apps/m_cluster/view.js` | bewegte Teile mit Kit-Befehlen (Bildschirm des Head Units, PC-Vorschau) |
| `apps/m_cluster/fields.js` | vorberechnete Texturen und kleine Bilder fürs Kombi |
| `apps/m_cluster/shader.js` | Fragment-Shader je Seite, Uniforms, WebGL-Prüfseite |
| `apps/m_cluster/mfont.js` | eigene eckige Ziffernschrift der Skalen |
| `apps/m_cluster/glow.js` | Formel des Punktraster-Glühens (gleich für Vorschau und Shader) |
| `apps/m_cluster/emblem.js`, `png.js`, `emblem.png` | Emblem: Lage oben mittig, freie Zonen mit Emblem, PNG-Leser (Node 8, nur zlib); Vorlage für `emblem.png` erzeugt `node kit/tools/m_cluster_emblem.js` |
| `apps/m_cluster/cluster.js` | Anbindung an den Cluster-Renderer: Ebenen, Animationen, Texte, Cut-outs, Status |
| `apps/m_cluster/modes.js` | Fahrmodus erkennen (Name oder Zahl), Auswahl der Fahrmodi, Anlernen (`drivemodes.json`) |
| `apps/m_cluster/ui.js` | Bildschirm des Head Units: Kopfzeile, Vorschau, Karten, Chips |
| `apps/m_cluster/main.js` | Signale, Fahrmodi, Motorart → Drehzahlskala (`scaleOf`, `kit/runtime/engine.js`), Sicherheitsregeln, Bildschirm |
| `kit/tools/test_m_cluster.js` | Kurztest (unter 2 s, auch in `test_quick.js`) |
| `kit/tools/m_cluster_sim.js` | Test-Simulator am PC: Regler für Tempo, Drehzahl, Größe und Lage, abspielbare Testfahrt (`node kit/tools/m_cluster_sim.js`, dann http://localhost:8792) |
| `kit/tools/m_cluster_icon.js` | erzeugt das App-Symbol `icon.png` (`--preview x.png`: groß auf dunklem und hellem Grund) |
| `kit/tools/m_cluster_preview.js` | PC-Vorschau als PNG (`--drive`, `--diesel`, `--cid`, `--zones`, `--noEmblem`, `--rpmMax/--redline`, `--fitScale/--fitX/--fitY`), `--webgl x.html` führt die echten Shader im Browser aus |
