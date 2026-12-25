// SPDX-License-Identifier: MIT

// Signed exterior turns and native QA stock. Keys use incoming phase
// (Wattle) and the first letters of the two stock bay roles.
export const POLYGON_STOCK = {
    wattle: {
        '-45': {"joints": {"0lr": "fx_pw450lrr", "0lm": "fx_pw450lmr", "0mr": "fx_pw450mrr", "0mm": "fx_pw450mmr", "1lr": "fx_pw451lrr", "1lm": "fx_pw451lmr", "1mr": "fx_pw451mrr", "1mm": "fx_pw451mmr"}},
        '45': {"joints": {"0lr": "fx_pw450lrl", "0lm": "fx_pw450lml", "0mr": "fx_pw450mrl", "0mm": "fx_pw450mml", "1lr": "fx_pw451lrl", "1lm": "fx_pw451lml", "1mr": "fx_pw451mrl", "1mm": "fx_pw451mml"}},
        '-60': {"joints": {"0lr": "fx_pw600lrr", "0lm": "fx_pw600lmr", "0mr": "fx_pw600mrr", "0mm": "fx_pw600mmr", "1lr": "fx_pw601lrr", "1lm": "fx_pw601lmr", "1mr": "fx_pw601mrr", "1mm": "fx_pw601mmr"}},
        '60': {"joints": {"0lr": "fx_pw600lrl", "0lm": "fx_pw600lml", "0mr": "fx_pw600mrl", "0mm": "fx_pw600mml", "1lr": "fx_pw601lrl", "1lm": "fx_pw601lml", "1mr": "fx_pw601mrl", "1mm": "fx_pw601mml"}},
        '-72': {"joints": {"0lr": "fx_pw720lrr", "0lm": "fx_pw720lmr", "0mr": "fx_pw720mrr", "0mm": "fx_pw720mmr", "1lr": "fx_pw721lrr", "1lm": "fx_pw721lmr", "1mr": "fx_pw721mrr", "1mm": "fx_pw721mmr"}},
        '72': {"joints": {"0lr": "fx_pw720lrl", "0lm": "fx_pw720lml", "0mr": "fx_pw720mrl", "0mm": "fx_pw720mml", "1lr": "fx_pw721lrl", "1lm": "fx_pw721lml", "1mr": "fx_pw721mrl", "1mm": "fx_pw721mml"}},
        '-120': {"joints": {"0lr": "fx_12wj0lrr", "0lm": "fx_12wj0lmr", "0mr": "fx_12wj0mrr", "0mm": "fx_12wj0mmr", "1lr": "fx_12wj1lrr", "1lm": "fx_12wj1lmr", "1mr": "fx_12wj1mrr", "1mm": "fx_12wj1mmr"}, "ends": {"incoming": {"0l": "fx_12w0le", "0m": "fx_12w0me", "1l": "fx_12w1le", "1m": "fx_12w1me"}, "outgoing": {"0m": "fx_12w0ms", "0r": "fx_12w0rs", "1m": "fx_12w1ms", "1r": "fx_12w1rs"}}},
        '120': {"joints": {"0lr": "fx_12wj0lrl", "0lm": "fx_12wj0lml", "0mr": "fx_12wj0mrl", "0mm": "fx_12wj0mml", "1lr": "fx_12wj1lrl", "1lm": "fx_12wj1lml", "1mr": "fx_12wj1mrl", "1mm": "fx_12wj1mml"}, "ends": {"incoming": {"0l": "fx_12w0le", "0m": "fx_12w0me", "1l": "fx_12w1le", "1m": "fx_12w1me"}, "outgoing": {"0m": "fx_12w0ms", "0r": "fx_12w0rs", "1m": "fx_12w1ms", "1r": "fx_12w1rs"}}},
    },
    tied: {
        '-45': {"joints": {"default": "fx_tp45r"}},
        '45': {"joints": {"default": "fx_tp45l"}},
        '-60': {"joints": {"default": "fx_tp60r"}},
        '60': {"joints": {"default": "fx_tp60l"}},
        '-72': {"joints": {"default": "fx_tp72r"}},
        '72': {"joints": {"default": "fx_tp72l"}},
        '-120': {"joints": {"default": "fx_12tjr"}, "ends": {"outgoing": {"default": "fx_90tbs"}, "incoming": {"default": "fx_90tbe"}}},
        '120': {"joints": {"default": "fx_12tjl"}, "ends": {"outgoing": {"default": "fx_12tbs"}, "incoming": {"default": "fx_12tbe"}}},
    },
    crib: {
        '-45': {"joints": {"mm": "fx_cpj45r"}},
        '45': {"joints": {"mm": "fx_cpj45l"}},
        '-60': {"joints": {"mm": "fx_cpj60r"}},
        '60': {"joints": {"mm": "fx_cpj60l"}},
        '-72': {"joints": {"mm": "fx_cpj72r"}},
        '72': {"joints": {"mm": "fx_cpj72l"}},
        '-120': {"joints": {"lr": "fx_12cjlrr", "lm": "fx_12cjlmr", "mr": "fx_12cjmrr", "mm": "fx_12cjmmr"}, "ends": {"incoming": {"l": "fx_12cle", "m": "fx_12cme"}, "outgoing": {"m": "fx_12cms", "r": "fx_12crs"}}},
        '120': {"joints": {"lr": "fx_12cjlrl", "lm": "fx_12cjlml", "mr": "fx_12cjmrl", "mm": "fx_12cjmml"}, "ends": {"incoming": {"l": "fx_12cle", "m": "fx_12cme"}, "outgoing": {"m": "fx_12cms", "r": "fx_12crs"}}},
    },
};
