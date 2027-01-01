# Balance — diorama raid sim

`npm run simulate` plays full runs with three bot temperaments
(cruel=always Feed, merciful=always Spare, greedy=always Bargain).
Bots build greedily toward the Core, then strengthen rooms on the
previewed path, and use one power per raid. 40 runs each, up to 20
raids. Bot-simulated only — human/headset pacing is Joseph's verdict.

Latest run (2027-01-01 redesign):

```
cruel:    raids survived avg 14.7/20, core deaths 31/40,
          outcomes {fled 350, core 267, tolled 3},
          mana avg 14.4, rep avg -98.8, kills avg 12.4, depth avg 2.4
merciful: raids survived avg 19.1/20, core deaths 4/40,
          outcomes {fled 350, core 158, tolled 259},
          mana avg 144.9, rep avg 98.7, kills avg 5.5, depth avg 3.8
greedy:   raids survived avg 17.4/20, core deaths 16/40,
          outcomes {fled 236, core 207, tolled 267},
          mana avg 163.2, rep avg 54.4, kills avg 9.9, depth avg 3.2
```

Reading: cruelty is the hard path (guild fines, Maud, no tolls),
mercy is survivable but not free, greed sits between. Known soft
spots: late-game mana hoards once the grid is full (bots run out of
hand before targets), and wipes are rare — parties usually flee or
reach the Core rather than die outright. First tuning pass moved
party HP/morale and room damage until raids stopped being a
procession to the Core (initial sim: death by raid ~2.3 for all).
