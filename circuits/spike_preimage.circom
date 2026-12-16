pragma circom 2.1.6;
include "../node_modules/circomlib/circuits/poseidon.circom";

// Spike circuit: prove knowledge of (k, s) with Poseidon(k, s) == commitment.
// commitment is public; k and s stay private.
template SpikePreimage() {
    signal input commitment;
    signal input k;
    signal input s;
    component h = Poseidon(2);
    h.inputs[0] <== k;
    h.inputs[1] <== s;
    commitment === h.out;
}
component main {public [commitment]} = SpikePreimage();
