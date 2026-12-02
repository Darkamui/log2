// Interpreter for the ROM's scene bytecode, as listed by tools/extract_scene.py: [offset, op, ...args].
// run() is a generator: every `yield` is one game frame. `host.call(n, args)` implements the calls and
// may return a value (pushed on the stack) or a generator (a call that takes time).

// Number of values each call takes from the stack (docs/DIALOGUE_AND_SCENES.md).
export const ARITY = {
  0: 0, 4: 0, 11: 0, 13: 0, 14: 0, 15: 0, 16: 0, 17: 1, 19: 1, 20: 1, 21: 1, 22: 1, 27: 1, 28: 1, 29: 1, 30: 1,
  31: 3, 33: 1, 38: 5, 39: 5, 40: 1, 41: 1, 45: 0, 46: 1, 49: 1, 51: 3, 52: 1, 53: 3, 54: 3, 55: 2, 56: 2, 57: 2,
  62: 3, 69: 1, 71: 4, 73: 2, 74: 0, 75: 0, 83: 2, 86: 1, 92: 1, 97: 0, 98: 2, 109: 2, 110: 2, 117: 4, 129: 0, 130: 0,
};

const BINARY = {
  and: (a, b) => (a && b ? 1 : 0), add: (a, b) => a + b, sub: (a, b) => a - b, mul: (a, b) => a * b,
  eq: (a, b) => +(a === b), ne: (a, b) => +(a !== b), gt: (a, b) => +(a > b), ge: (a, b) => +(a >= b),
  lt: (a, b) => +(a < b), le: (a, b) => +(a <= b),
};

// Returns what is left on the stack: a condition's truth value, a dialogue script's "go to slot", or undefined.
export function* run(script, host) {
  const at = new Map(script.map((ins, i) => [ins[0], i]));
  const stack = [];
  let acc = 0;
  for (let pc = 0, guard = 0; pc < script.length; pc++) {
    if (++guard > 10000) throw new Error('script does not end');
    const [, op, arg] = script[pc];
    switch (op) {
      case 'push': stack.push(arg); break;
      case 'pushn': stack.push(...arg); break;
      case 'pop': stack.pop(); break;
      case 'neg': stack.push(-stack.pop()); break;
      case 'not': stack.push(stack.pop() ? 0 : 1); break;
      case 'typehandler': acc = stack.pop(); break;
      case 'jump': pc = at.get(arg) - 1; break;
      case 'jz': if (!stack.pop()) pc = at.get(arg) - 1; break;
      case 'end': return stack.pop();
      case 'call': {
        const n = ARITY[arg];
        if (n === undefined) throw new Error(`unknown script call ${arg}`);
        const args = n ? stack.splice(-n) : [];
        let r = arg === 0 ? acc : host.call(arg, args);
        if (r && typeof r.next === 'function') r = yield* r;
        if (r !== undefined && r !== null) stack.push(r);
        break;
      }
      default: {
        if (!BINARY[op]) throw new Error(`unknown script op ${op}`);
        const b = stack.pop(), a = stack.pop();
        stack.push(BINARY[op](a, b));
      }
    }
  }
  return stack.pop();
}

// For scripts that take no time (conditions, entry scripts).
export function runNow(script, host) {
  const it = run(script, host);
  const s = it.next();
  if (!s.done) throw new Error('script waits where it must not');
  return s.value;
}
