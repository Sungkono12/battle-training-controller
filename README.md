# slotscout-21 — battle.training controller

Controller bot untuk [battle.training](https://battle.training), bot: **slotscout-21**
(link bot: https://battle.training/bots/slotscout-21).

Strategi: draft 2×MBT + 2×scout bergerak bersama ke objective terberat.
Routing memakai BFS distance-field per objective (terrain passable),
waypoint 4-arah, focus-fire target low-hp, lead target, halt-to-shoot
MBT, dan dodge artillery incoming.

Hasil uji lokal (engine sama dengan ladder, replay terverifikasi):
70,0% win rate (56-24, 80 game vs brawler/holder/hunter/random),
refused 3,2/game, 0 tick errors, tick p99 0,055 ms.

Disclosure: kode ditulis dengan bantuan AI dan diarahkan manusia.
