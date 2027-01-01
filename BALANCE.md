# Balance — diorama raid sim

`npm run simulate` plays full runs with three bot temperaments
(cruel=always Feed, merciful=always Spare, greedy=always Bargain).
Bots build greedily toward the Core, then strengthen rooms on the
previewed path, and use one power per raid. 40 runs each, up to 20
raids. Bot-simulated only — human/headset pacing is Joseph's verdict.

Latest run (2027-01-01 mana-cleansing mechanic; bots scout, lure,
host tourists, craft, collect pressure, build mid-raid, Vent/Stir):

```
cruel:    raids survived avg 12.3/20, core deaths 21/40,
          outcomes {core 136, tolled 149, fled 229},
          cleansed-bank 41.0, raw 101.5, cleansed-total 354.6,
          death-mana 45.2, rep -66.0, kills 3.8, depth 2.1
merciful: raids survived avg 19.2/20, core deaths 5/40,
          outcomes {core 118, tolled 439, fled 215},
          cleansed-bank 56.1, raw 55.0, cleansed-total 438.1,
          death-mana 47.7, rep 100.0, kills 6.0, depth 3.8
greedy:   raids survived avg 17.9/20, core deaths 10/40,
          outcomes {core 100, tolled 489, fled 135},
          cleansed-bank 53.5, raw 70.7, cleansed-total 407.9,
          death-mana 15.9, rep 91.8, kills 1.7, depth 3.5
```

Reading: all three temperaments are viable; cruelty is the hard
path (guild fines, Maud, raw mana hoards unspent because visitors
die or flee before cleansing it), mercy compounds (tourists, tolls,
requests), greed sits between. Cleansing funds ~18–22 mana per
raid; death release is a meaningful cruel supplement, not the
economy. Anti-stall checks: sick visitors cleanse at 55%,
overstay guild heat sours cleansing and costs reputation, cleansed
cap + hoard evaporation bound the bank. Economy invariants
(mana ≤ cap, raw ≥ 0) are asserted in the sim. Soft spot: late
banks still sit near cap once the grid fills and hands empty.
