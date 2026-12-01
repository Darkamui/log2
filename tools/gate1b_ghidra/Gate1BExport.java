// Export local decompiler/disassembly evidence, with analysis labels kept distinct.
// @category Gate1B
import ghidra.app.script.GhidraScript;
import ghidra.app.decompiler.*;
import ghidra.program.model.listing.*;
import java.nio.file.*;
import java.io.*;

public class Gate1BExport extends GhidraScript {
    public void run() throws Exception {
        Path output = Path.of(getScriptArgs()[0]);
        Files.createDirectories(output);
        DecompInterface decompiler = new DecompInterface();
        decompiler.openProgram(currentProgram);
        int count = 0, failed = 0;
        try (PrintWriter index = new PrintWriter(Files.newBufferedWriter(output.resolve("functions.tsv")))) {
            index.println("address\tname\tbytes\tdecompiled");
            FunctionIterator functions = currentProgram.getFunctionManager().getFunctions(true);
            while (functions.hasNext()) {
                Function function = functions.next();
                long entry = function.getEntryPoint().getOffset();
                // Bounded native engine area. Omit library routines/data above it.
                if (entry < 0x08000000L || entry >= 0x08030000L) continue;
                String stem = function.getEntryPoint() + "_" + function.getName().replaceAll("[^a-zA-Z0-9_]", "_");
                DecompileResults result = decompiler.decompileFunction(function, 10, monitor);
                boolean ok = result.decompileCompleted();
                index.println(function.getEntryPoint() + "\t" + function.getName() + "\t" + function.getBody().getNumAddresses() + "\t" + ok);
                if (ok) Files.writeString(output.resolve(stem + ".c"), "/* Decompiled interpretation; labels from pinned research or analysis. */\n" + result.getDecompiledFunction().getC());
                else { failed++; Files.writeString(output.resolve(stem + ".error.txt"), result.getErrorMessage()); }
                try (PrintWriter asm = new PrintWriter(Files.newBufferedWriter(output.resolve(stem + ".asm.txt")))) {
                    InstructionIterator instructions = currentProgram.getListing().getInstructions(function.getBody(), true);
                    while (instructions.hasNext()) {
                        Instruction instruction = instructions.next();
                        asm.print(instruction.getAddress() + " ");
                        for (byte b : instruction.getBytes()) asm.printf("%02x", b & 255);
                        asm.println(" " + instruction);
                    }
                }
                count++;
            }
        } finally { decompiler.dispose(); }
        Files.writeString(output.resolve("summary.txt"), "language=" + currentProgram.getLanguageID() + "\nprogram_image_base=" + currentProgram.getImageBase() +
            "\nrom_memory_block_start=" + currentProgram.getMemory().getBlocks()[0].getStart() +
            "\nexported_functions=" + count + "\ndecompiler_failures=" + failed + "\n");
        println("GATE1B exported=" + count + " failures=" + failed);
    }
}
