// Seed known entry points in an analysis database; never writes the input ROM.
// @category Gate1B
import ghidra.app.script.GhidraScript;
import ghidra.program.model.address.Address;
import ghidra.program.model.lang.Register;
import java.nio.file.*;
import java.math.BigInteger;
import ghidra.app.cmd.disassemble.DisassembleCommand;
import ghidra.program.model.address.AddressSet;
import ghidra.program.model.listing.Instruction;
import java.util.*;

public class Gate1BSeed extends GhidraScript {
    public void run() throws Exception {
        Register mode = currentProgram.getRegister("TMode");
        // This task's known engine routines are Thumb. Bound decoding to that region;
        // do not let heuristics interpret compressed graphics/pointer tables as code.
        AddressSet engine = new AddressSet(toAddr(0x08000100L), toAddr(0x0802ffffL));
        currentProgram.getProgramContext().setValue(mode, engine.getMinAddress(), engine.getMaxAddress(), BigInteger.ONE);
        for (String line : Files.readAllLines(Path.of(getScriptArgs()[0]))) {
            if (line.isBlank() || line.startsWith("#")) continue;
            String[] fields = line.split("\\s+");
            Address address = toAddr(Long.parseLong(fields[0], 16));
            if (!fields[1].equals("thumb")) throw new IllegalArgumentException("Bounded engine seed must be Thumb");
            new DisassembleCommand(address, engine, true).applyTo(currentProgram, monitor);
            if (getFunctionAt(address) == null) createFunction(address, fields[2]);
            else getFunctionAt(address).setName(fields[2], ghidra.program.model.symbol.SourceType.USER_DEFINED);
            println("SEED " + address + " " + fields[1] + " " + fields[2]);
        }
        // Follow concrete direct calls, not arbitrary words that resemble pointers.
        Set<Address> visited = new HashSet<>();
        for (int pass = 0; pass < 8; pass++) {
            List<Address> targets = new ArrayList<>();
            var instructions = currentProgram.getListing().getInstructions(engine, true);
            while (instructions.hasNext()) {
                Instruction instruction = instructions.next();
                if (!instruction.getFlowType().isCall()) continue;
                for (Address target : instruction.getFlows())
                    if (engine.contains(target) && visited.add(target)) targets.add(target);
            }
            if (targets.isEmpty()) break;
            for (Address target : targets) {
                new DisassembleCommand(target, engine, true).applyTo(currentProgram, monitor);
                if (getFunctionAt(target) == null) createFunction(target, null);
            }
            println("DIRECT_CALL_PASS " + pass + " targets=" + targets.size());
        }
    }
}
