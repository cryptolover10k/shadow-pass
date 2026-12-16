pragma circom 2.1.6;
include "../node_modules/circomlib/circuits/poseidon.circom";

// ticket_spend: Merkle membership + nullifier, bound to merchant and request.
// Public: root, nullifierHash, merchantHash, requestHash
// Private: k, s, pathElements[depth], pathIndices[depth]
template TicketSpend(depth) {
    signal input root;
    signal input nullifierHash;
    signal input merchantHash;
    signal input requestHash;
    signal input k;
    signal input s;
    signal input pathElements[depth];
    signal input pathIndices[depth];

    component commitment = Poseidon(2);
    commitment.inputs[0] <== k;
    commitment.inputs[1] <== s;

    component nullifier = Poseidon(2);
    nullifier.inputs[0] <== k;
    nullifier.inputs[1] <== 1;
    nullifierHash === nullifier.out;

    signal cur[depth + 1];
    signal left[depth];
    signal right[depth];
    signal diff[depth];
    component node[depth];
    cur[0] <== commitment.out;
    for (var i = 0; i < depth; i++) {
        pathIndices[i] * (1 - pathIndices[i]) === 0;
        diff[i] <== pathElements[i] - cur[i];
        left[i] <== cur[i] + pathIndices[i] * diff[i];
        right[i] <== cur[i] + pathElements[i] - left[i];
        node[i] = Poseidon(2);
        node[i].inputs[0] <== left[i];
        node[i].inputs[1] <== right[i];
        cur[i + 1] <== node[i].out;
    }
    root === cur[depth];

    // Bind merchant/request into the proof so it cannot be replayed elsewhere.
    signal merchantSq <== merchantHash * merchantHash;
    signal requestSq <== requestHash * requestHash;
    signal bind <== merchantSq + requestSq;
    bind === merchantHash * merchantHash + requestHash * requestHash;
}
component main {public [root, nullifierHash, merchantHash, requestHash]} = TicketSpend(20);
