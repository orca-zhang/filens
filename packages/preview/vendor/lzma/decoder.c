#include <stdint.h>
#include "LzmaDec.h"
#include "Ppmd7.h"

typedef struct {
    ISzAlloc allocator;
    uintptr_t scratch;
} DecoderArena;

static void *allocate(ISzAllocPtr allocator, size_t size)
{
    const uintptr_t start = ((const DecoderArena *)allocator)->scratch;
    if (size > UINTPTR_MAX - start)
        return NULL;
    const uintptr_t end = start + size;
    const size_t needed = end / 65536 + (end % 65536 != 0);
    const size_t current = __builtin_wasm_memory_size(0);
    if (needed > current && __builtin_wasm_memory_grow(0, needed - current) == (size_t)-1)
        return NULL;
    return (void *)start;
}

static void release(ISzAllocPtr allocator, void *address)
{
    (void)allocator;
    (void)address;
}

typedef struct {
    IByteIn stream;
    const Byte *next, *end;
    BoolInt truncated;
} PpmdInput;

static Byte read_ppmd_byte(IByteInPtr stream)
{
    PpmdInput *input = (PpmdInput *)stream;
    if (input->next != input->end)
        return *input->next++;
    input->truncated = True;
    return 0;
}

static int decode_ppmd(DecoderArena *arena, const Byte *source, SizeT input, const Byte *properties,
    Byte *output, SizeT size, uint32_t *summary)
{
    const unsigned order = properties[1];
    const UInt32 memory = ((UInt32)properties[2] | ((UInt32)properties[3] << 8)) << 10;
    if (order < PPMD7_MIN_ORDER || order > 12 || memory < PPMD7_MIN_MEM_SIZE || memory > (2u << 20)
        || properties[4] != 0)
        return SZ_ERROR_UNSUPPORTED;
    // The decoder state is larger than the WASM stack. Keep it beside the model buffer.
    CPpmd7 *model = allocate(&arena->allocator, sizeof(*model));
    if (!model)
        return SZ_ERROR_MEM;
    arena->scratch += sizeof(*model);
    Ppmd7_Construct(model);
    if (!Ppmd7_Alloc(model, memory, &arena->allocator))
        return SZ_ERROR_MEM;

    PpmdInput reader = {{read_ppmd_byte}, source, source + input, False};
    model->rc.dec.Stream = &reader.stream;
    if (!Ppmd7z_RangeDec_Init(&model->rc.dec) || reader.truncated)
        return SZ_ERROR_DATA;
    Ppmd7_Init(model, order);
    for (SizeT written = 0; written < size; written++) {
        const int symbol = Ppmd7z_DecodeSymbol(model);
        if (symbol < 0 || reader.truncated)
            return SZ_ERROR_DATA;
        output[written] = (Byte)symbol;
    }
    if (reader.next != reader.end || !Ppmd7z_RangeDec_IsFinishedOK(&model->rc.dec))
        return SZ_ERROR_DATA;
    summary[0] = input;
    summary[1] = size;
    summary[2] = LZMA_STATUS_MAYBE_FINISHED_WITHOUT_MARK;
    return SZ_OK;
}

int decode(const Byte *source, SizeT input, const Byte *properties, Byte *output, SizeT size, uint32_t *summary)
{
    DecoderArena arena = {{allocate, release}, ((uintptr_t)output + size + 7) & ~(uintptr_t)7};
    // 255 is outside the LZMA property range and identifies the PPMd header.
    if (properties[0] == 255)
        return decode_ppmd(&arena, source, input, properties, output, size, summary);
    // LzmaDecode uses the output as its dictionary and allocates only its probability table.
    ELzmaStatus status;
    const int result = LzmaDecode(output, &size, source, &input, properties, LZMA_PROPS_SIZE,
        LZMA_FINISH_END, &status, &arena.allocator);
    summary[0] = input;
    summary[1] = size;
    summary[2] = status;
    return result;
}
