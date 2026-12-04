# M Badge

Zeigt **nur das M-Badge oben in der Mitte des Kombis**, immer, solange das Auto an ist, in jedem Fahrmodus. Beim
Erscheinen baut ein Lichtstreifen das Badge entlang der M-Streifen auf, danach läuft ein Glanz darüber; wahlweise
läuft der Glanz alle paar Minuten noch einmal. Alles andere im Kombi bleibt BMWs Anzeige.

Das Bild (`apps/m_badge/badge.png`) ist dasselbe wie das Emblem von [M Kombi](m_cluster.md), immer waagrecht mittig.
Wo genau, hängt von der **Fläche** ab (Einstellung, siehe [Zwei Flächen](#zwei-flächen-nmkw)): standardmäßig oben am
Rand von BMWs Kartenbereich (Nm/kW bleibt sichtbar), wahlweise genau an der Stelle des M-Kombi-Emblems, etwa 55 px
höher (dann blendet das Kombi Nm/kW aus). Das Bild ist austauschbar (PNG, 8 Bit RGBA oder RGB, ohne Interlace, durchsichtiger Grund, höchstens 232 × 120 px). Wer
dort ein BMW- oder M-Logo ablegt, verwendet eine Marke von BMW; das ist nur für den privaten Gebrauch gedacht und
gehört nicht in ein öffentliches Repository oder eine veröffentlichte App.

Das App-Symbol (`apps/m_badge/icon.png`) ist dasselbe wie bei M Kombi: drei schräge Farbstreifen.

<p align="center">
  <img src="screens/m_badge_anim.png" alt="M Badge: Animation beim Erscheinen, Bild für Bild" width="100%">
  <img src="screens/m_badge_cid.png" alt="M Badge: Bildschirm im Head Unit" width="100%">
</p>

<sub>PC-Vorschau (`node kit/tools/m_badge_preview.js`). Oben die Animation beim Erscheinen (je 40 ms ein Bild, hier
eine Auswahl), unten der Bildschirm im Head Unit.</sub>

## Die Animation

| Art | Dauer | Was passiert |
|---|---|---|
| Aufbau und Glanz (beim Erscheinen) | 1,7 s | Ein heller Lichtstreifen in der Neigung der M-Streifen läuft von links nach rechts und baut das Badge mit weicher Kante auf; es wächst dabei sanft von 94 % auf 100 % und leuchtet kurz heller. Danach, ab 1,0 s, läuft **einmal** ein Glanz über das Badge, auf dem Chrom stärker als auf den Farben. |
| Nur einblenden | 0,5 s | weich einblenden; auch beim Wiedererscheinen innerhalb einer Minute (wer das Auto kurz aus- und wieder anmacht, sieht nicht jedes Mal den ganzen Aufbau) |
| Glanz zwischendurch | 0,8 s | nur der Glanz, alle 2, 5 (Standard), 10 oder 30 Minuten, oder aus |

Nach dem Aufbau läuft der Glanz genau einmal (der Test prüft das). Gegenüber der Startanimation von M Kombi bis 1.4.5 (Zoom von 82 % mit hartem Einblenden, ein schmaler Lichtstreifen,
50 ms je Bild) baut sie das Badge entlang seiner Streifen auf, mit weicher Kante, einem Glanz mit hellem Kern und
weichem Hof und 40 ms je Bild. Alle Bilder rechnet die App einmal vorab (`badge.js`); ins Kombi geht je Bild nur das
kleine Badge (112 × 70 px). Das letzte Bild jeder Animation ist genau das ruhige Badge.

## Zwei Flächen (Nm/kW)

Über den **Cluster-Renderer** (Store-Werkzeug, ab 0.8.19, separat installieren) legt die App eine einzige kleine
Bildebene an (`kombi.js`), sonst nichts. Der Renderer bietet im iDrive 7 zwei Flächen im Kombi:

| Fläche (Einstellung) | Wo das Badge steht | Nm/kW | Sonst |
|---|---|---|---|
| **Kartenbereich** (Standard) | BMWs Kartenbereich in der Mitte (Slot 0x100, 1088 × 480, im Kombi ab x 416, y 120; dieselbe Fläche wie Waze on Cluster): oben an seinem Rand, Bild bei y 120–190 im Kombi | bleibt | Solange das Badge zu sehen ist, ersetzt die App dort BMWs eigene Karte im Kombi. Läuft Waze on Cluster, liegt das Badge über dessen Karte (beide Apps zeichnen in dieselbe Szene). Zeigt das Kombi BMWs Assistenzansicht, tritt der Bereich zurück (wie BMWs Karte). Keine Cut-outs: dort schnitten sie nur fremde Ebenen wie Waze auf. |
| **Ganzes Kombi** | Slot 0x203, 1920 × 720: genau an der Stelle des M-Kombi-Emblems, Bild bei y 65–135 | weg | Solange diese Fläche gezeigt wird, nimmt das Kombi BMWs Mediawidget vom Bildschirm (Slot 0x200, dort stehen Nm und kW), egal welche App sie nutzt (README des Renderers, im Auto gesehen). Cut-outs halten Kontrollleuchten links und rechts und die Mitte ab 4 px unter dem Badge (y 139) frei, auch vor anderen Apps. |

Waze on Cluster nutzt den Kartenbereich; deshalb bleibt Nm/kW dort stehen.

- **Check-Control:** Meldungen erscheinen in BMWs Mitte, das Badge bleibt stehen (Standard); wahlweise tritt die App
  bei einer neuen Meldung 10 bis 120 s ganz zurück. Während einer Warnung sperrt das Kombi die Mitte ohnehin selbst.
- **Wann:** solange das Auto nicht als ausgeschaltet gemeldet ist (Fahrzeugzustand) und Signale vom Auto kommen; ohne
  Verbindung zum Auto oder mit dem Auto aus tritt die App zurück und gibt die Fläche frei (Kartenbereich sofort,
  ganzes Kombi nach 3 s).
- **Mit M Kombi zusammen:** Im Kartenbereich steht das Badge 55 px unter dem Emblem von M Kombi; ist die M-Anzeige
  zu sehen, wären es zwei Badges übereinander, dann bei M Kombi „Emblem: Aus“ wählen (sein Cut-out der Mitte gilt nur
  für das ganze Kombi und schneidet das Badge im Kartenbereich nicht). Auf dem ganzen Kombi liegt das Badge
  deckungsgleich über dem Emblem; dort bei M Kombi das Emblem anlassen, mit „Emblem: Aus“ schnitte sein Cut-out das
  Badge weg, solange die M-Anzeige zu sehen ist.

## Der Bildschirm im Head Unit

Links das Badge groß; es spielt die Animation mit, wenn sie im Kombi läuft oder mit **Animation zeigen** von Hand
gestartet wird (auf dem Bildschirm auch, wenn das Kombi gerade BMW zeigt). Rechts, ob das Badge im Kombi ist (und warum
nicht), der Zustand des Cluster-Renderers und die Einstellungen kurz. Knöpfe: **Badge an/aus**, **Animation zeigen**,
**Einstellungen**.

## Einstellungen

| Einstellung | Standard | Sonst |
|---|---|---|
| M-Badge im Kombi | an (immer, solange das Auto an ist) | aus (BMW-Anzeige) |
| Fläche im Kombi | Kartenbereich (Nm/kW bleibt, Badge etwas tiefer) | ganzes Kombi (Stelle des M-Kombi-Emblems, Nm/kW aus) |
| Animation beim Erscheinen | Aufbau und Glanz | nur einblenden, aus |
| Glanz zwischendurch | alle 5 min | 2, 10, 30 min, aus |
| Bei Check-Control zurücktreten | nie (Meldungen sind in der Mitte frei) | 10–120 s BMW-Anzeige |
| Lage senkrecht (Erweitert) | 0 px | −12 bis +12 px (im Kartenbereich nur nach unten: das Bild steht schon am oberen Rand) |

## Nicht geprüft (nur im Auto möglich)

Geprüft ist am PC: Lage und freie Zonen (gleich wie das Emblem von M Kombi), jedes Bild der Animationen, die Befehle an
den Cluster-Renderer gegen eine Attrappe seines Clients, die Regeln, wann die App zurücktritt, und der Bildschirm
(`node kit/tools/test_m_badge.js`, auch mit Node 8). **Nicht** geprüft:

- ob der Renderer des Kombis 25 neue Bilder je Sekunde für die Ebene annimmt und so flüssig zeigt (M Kombi schickt in
  seiner Startanimation 20 je Sekunde, auch das ist im Auto noch nicht bestätigt);
- **Kartenbereich:** ob der Rest des Bereichs durchsichtig bleibt (BMWs Anzeige darunter zu sehen) oder dunkel wird,
  solange nur das kleine Badge darauf liegt (Waze füllt den Bereich ganz, daher ist das von dort nicht bekannt); ob das
  Kombi dort wirklich nur BMWs Karte ersetzt und sonst nichts aus der Mitte nimmt; wie es über Waze wirkt;
- ob die Fläche mit nur dem kleinen Badge darauf zuverlässig gezeigt wird, auch direkt nach dem Start des Autos;
- wie es mit M Kombi zusammen wirkt (zwei Apps auf derselben Fläche);
- ob BMW im G42 oben in der Mitte etwas zeigt, das das Badge verdeckt (Check-Control-Symbole, Fahrerassistenz);
- welche Werte des Fahrzeugzustands der G42 beim Ausschalten meldet (die App tritt bei 1–3 zurück, wie M Kombi).

## Für Entwickler

| Datei | Inhalt |
|---|---|
| `apps/m_badge/badge.js` | Lage, freie Zonen, Bilder der Animationen |
| `apps/m_badge/kombi.js` | Cluster-Renderer: Bildebene, Cut-outs, zeigen/verbergen, Animation mit eigenem Takt |
| `apps/m_badge/main.js` | Kern (wann das Badge zu sehen ist, Check-Control, Glanz zwischendurch) und Bildschirm |
| `apps/m_badge/ui.js` | Bildschirm im Head Unit |
| `apps/m_badge/png.js`, `badge.png`, `icon.png` | PNG-Leser (wie M Kombi), das Badge, das App-Symbol |
| `kit/tools/test_m_badge.js` | Kurztest (läuft in `test_quick.js` mit) |
| `kit/tools/m_badge_preview.js` | PC-Vorschau: Bildschirm und Bildfolge der Animation (`--frames d`: jedes Bild einzeln) |
