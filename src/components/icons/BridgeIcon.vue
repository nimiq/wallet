<template>
    <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" class="bridge">
        <defs>
            <radialGradient id="bridge-icon-gradient" cx="1" cy="1" r="1.2">
                <stop offset="0" stop-color="#265dd7"/>
                <stop offset="1" stop-color="#0582ca"/>
            </radialGradient>
        </defs>
        <circle cx="32" cy="32" r="28" fill="url(#bridge-icon-gradient)"/>
        <g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">
            <path stroke-width="3" d="M12 39h40M22 21v25M42 21v25"/>
            <path stroke-width="2.25" d="M12 33.5Q18.5 31 22 22.5Q32 42 42 22.5Q45.5 31 52 33.5"/>
            <path stroke-width="1.75" d="M27 30.5V39M32 33V39M37 30.5V39"/>
        </g>
    </svg>
</template>
